//! Tolerant parser for the official pull-record response. Unknown fields are kept in a
//! bounded `raw_json` copy; missing critical fields fail the pool without writing data.

use crate::constants::{API_MAX_JSON_DEPTH, MAX_EXPORT_RAW_JSON_BYTES};
use crate::util::{bounded_value_json, json_depth_ok, normalize_time_text};
use serde_json::Value;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalizedRecord {
    pub resource_id: i64,
    pub quality: u32,
    pub resource_kind: String,
    pub units: u32,
    pub pulled_at_raw: String,
    pub api_name: String,
    pub raw_json: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PoolResponseError {
    LinkExpired,
    AuthOrScope,
    ProtocolChanged(&'static str),
}

/// Interprets an official pool response body.
pub fn parse_pool_response(bytes: &[u8]) -> Result<Vec<NormalizedRecord>, PoolResponseError> {
    if !json_depth_ok(bytes, API_MAX_JSON_DEPTH) {
        return Err(PoolResponseError::ProtocolChanged("json_depth"));
    }
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|_| PoolResponseError::ProtocolChanged("invalid_json"))?;
    let obj = value
        .as_object()
        .ok_or(PoolResponseError::ProtocolChanged("not_object"))?;
    let code = obj
        .get("code")
        .and_then(|v| v.as_i64())
        .ok_or(PoolResponseError::ProtocolChanged("missing_code"))?;
    if code == -1 {
        return Err(PoolResponseError::LinkExpired);
    }
    if code != 0 {
        return Err(PoolResponseError::AuthOrScope);
    }
    let data = match obj.get("data") {
        None | Some(Value::Null) => return Ok(vec![]),
        Some(Value::Array(arr)) => arr,
        Some(_) => return Err(PoolResponseError::ProtocolChanged("data_not_array")),
    };
    let mut out = Vec::with_capacity(data.len());
    for item in data {
        out.push(parse_record(item)?);
    }
    Ok(out)
}

fn int_field(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => {
            let t = s.trim();
            if t.is_empty() || t.len() > 20 {
                None
            } else {
                t.parse::<i64>().ok()
            }
        }
        _ => None,
    }
}

fn parse_record(value: &Value) -> Result<NormalizedRecord, PoolResponseError> {
    let obj = value
        .as_object()
        .ok_or(PoolResponseError::ProtocolChanged("record_not_object"))?;
    let resource_id = obj
        .get("resourceId")
        .and_then(int_field)
        .filter(|id| *id >= 0)
        .ok_or(PoolResponseError::ProtocolChanged("missing_resourceId"))?;
    let quality_i = obj
        .get("qualityLevel")
        .and_then(int_field)
        .ok_or(PoolResponseError::ProtocolChanged("missing_qualityLevel"))?;
    if !(1..=5).contains(&quality_i) {
        return Err(PoolResponseError::ProtocolChanged("invalid_qualityLevel"));
    }
    let quality = quality_i as u32;
    let resource_kind = obj
        .get("resourceType")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 64)
        .ok_or(PoolResponseError::ProtocolChanged("missing_resourceType"))?
        .to_string();
    let count_i = match obj.get("count") {
        None | Some(Value::Null) => 1,
        Some(v) => int_field(v).ok_or(PoolResponseError::ProtocolChanged("invalid_count"))?,
    };
    if !(1..=1000).contains(&count_i) {
        return Err(PoolResponseError::ProtocolChanged("invalid_count"));
    }
    let time_raw = obj
        .get("time")
        .and_then(|v| v.as_str())
        .ok_or(PoolResponseError::ProtocolChanged("missing_time"))?;
    let pulled_at_raw =
        normalize_time_text(time_raw).ok_or(PoolResponseError::ProtocolChanged("invalid_time"))?;
    let api_name = obj
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .chars()
        .take(200)
        .collect::<String>();

    Ok(NormalizedRecord {
        resource_id,
        quality,
        resource_kind,
        units: count_i as u32,
        pulled_at_raw,
        api_name,
        raw_json: bounded_value_json(value),
    })
}

/// Re-validates a `raw_json` string for imports; returns bounded text or `None`.
pub fn sanitize_raw_json(value: Option<&Value>) -> String {
    match value {
        Some(Value::Object(_)) | Some(Value::Array(_)) | Some(Value::String(_)) => {
            let s = bounded_value_json(value.unwrap());
            if s.len() <= MAX_EXPORT_RAW_JSON_BYTES {
                s
            } else {
                "{}".to_string()
            }
        }
        _ => "{}".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_response_and_keeps_unknown_fields() {
        let body = r#"{"code":0,"message":"","data":[{"cardPoolType":"角色精准调谐","resourceId":1211,"qualityLevel":5,"resourceType":"角色","name":"某角色","count":1,"time":"2026-01-15 10:00:00","futureField":{"x":1}}],"extraTop":true}"#;
        let records = parse_pool_response(body.as_bytes()).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].resource_id, 1211);
        assert_eq!(records[0].quality, 5);
        assert_eq!(records[0].units, 1);
        assert_eq!(records[0].pulled_at_raw, "2026-01-15 10:00:00");
        assert!(records[0].raw_json.contains("futureField"));
    }

    #[test]
    fn tolerates_missing_or_empty_data() {
        assert!(parse_pool_response(br#"{"code":0}"#).unwrap().is_empty());
        assert!(parse_pool_response(br#"{"code":0,"data":null}"#)
            .unwrap()
            .is_empty());
        assert!(parse_pool_response(br#"{"code":0,"data":[]}"#)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn classifies_error_codes() {
        assert_eq!(
            parse_pool_response(br#"{"code":-1,"message":"expired"}"#).unwrap_err(),
            PoolResponseError::LinkExpired
        );
        assert_eq!(
            parse_pool_response(br#"{"code":7,"message":"no"}"#).unwrap_err(),
            PoolResponseError::AuthOrScope
        );
        assert!(matches!(
            parse_pool_response(b"not json").unwrap_err(),
            PoolResponseError::ProtocolChanged("invalid_json")
        ));
        assert!(matches!(
            parse_pool_response(br#"{"code":0,"data":{}}"#).unwrap_err(),
            PoolResponseError::ProtocolChanged("data_not_array")
        ));
    }

    #[test]
    fn rejects_missing_critical_fields() {
        for body in [
            r#"{"code":0,"data":[{"qualityLevel":5,"resourceType":"角色","time":"2026-01-15 10:00:00"}]}"#,
            r#"{"code":0,"data":[{"resourceId":1,"qualityLevel":9,"resourceType":"角色","time":"2026-01-15 10:00:00"}]}"#,
            r#"{"code":0,"data":[{"resourceId":1,"qualityLevel":5,"time":"2026-01-15 10:00:00"}]}"#,
            r#"{"code":0,"data":[{"resourceId":1,"qualityLevel":5,"resourceType":"角色","time":"bad"}]}"#,
            r#"{"code":0,"data":[{"resourceId":1,"qualityLevel":5,"resourceType":"角色","time":"2026-01-15 10:00:00","count":0}]}"#,
        ] {
            assert!(matches!(
                parse_pool_response(body.as_bytes()).unwrap_err(),
                PoolResponseError::ProtocolChanged(_)
            ));
        }
    }

    #[test]
    fn rejects_deeply_nested_json() {
        let mut body = String::from("{\"code\":0,\"data\":[");
        for _ in 0..100 {
            body.push('[');
        }
        body.push('1');
        for _ in 0..100 {
            body.push(']');
        }
        body.push_str("]}");
        assert_eq!(
            parse_pool_response(body.as_bytes()).unwrap_err(),
            PoolResponseError::ProtocolChanged("json_depth")
        );
    }
}
