//! Signature trust roots and verification for signed update envelopes.
//!
//! The public keys below are development/test roots. Production releases must replace
//! them together with the private release keys and a protected release pipeline.

use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};

pub const CATALOG_KEY_ID: &str = "catalog-dev-1";
pub const CATALOG_PUBLIC_KEY_HEX: &str =
    "ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c";
pub const ASSET_KEY_ID: &str = "asset-dev-1";
pub const ASSET_PUBLIC_KEY_HEX: &str =
    "1398f62c6d1a457c51ba6a4b5f3dbd2f69fca93216218dc8997e416bd17d93ca";

#[derive(Clone, Debug)]
pub struct TrustRoot {
    pub key_id: String,
    pub public_key_hex: String,
}

impl TrustRoot {
    pub fn catalog() -> Option<Self> {
        option_or_static(CATALOG_KEY_ID, CATALOG_PUBLIC_KEY_HEX)
    }

    pub fn asset() -> Option<Self> {
        option_or_static(ASSET_KEY_ID, ASSET_PUBLIC_KEY_HEX)
    }
}

fn option_or_static(key_id: &str, hex_key: &str) -> Option<TrustRoot> {
    if hex_key.is_empty() {
        None
    } else {
        Some(TrustRoot {
            key_id: key_id.to_string(),
            public_key_hex: hex_key.to_string(),
        })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct SignedEnvelope {
    pub schema_version: u32,
    pub sequence: u64,
    pub sha256: String,
    /// Relative path under the code-owned update base (no scheme/host/`..`).
    pub path: String,
    pub signature_key_id: String,
    pub signature: String,
}

pub fn signing_payload(
    schema_version: u32,
    sequence: u64,
    sha256: &str,
    key_id: &str,
    path: &str,
) -> String {
    format!("wuwa-update-v1\n{schema_version}\n{sequence}\n{sha256}\n{key_id}\n{path}")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TrustError {
    UnknownKey,
    MalformedKey,
    MalformedSignature,
    InvalidSignature,
}

impl std::fmt::Display for TrustError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let s = match self {
            TrustError::UnknownKey => "unknown signing key",
            TrustError::MalformedKey => "malformed trust key",
            TrustError::MalformedSignature => "malformed signature",
            TrustError::InvalidSignature => "signature verification failed",
        };
        f.write_str(s)
    }
}

/// Verifies `envelope.signature` over the canonical envelope payload with a pinned root.
pub fn verify_envelope(envelope: &SignedEnvelope, root: &TrustRoot) -> Result<(), TrustError> {
    if envelope.signature_key_id != root.key_id {
        return Err(TrustError::UnknownKey);
    }
    let key_bytes = hex::decode(&root.public_key_hex).map_err(|_| TrustError::MalformedKey)?;
    let key_arr: [u8; 32] = key_bytes.try_into().map_err(|_| TrustError::MalformedKey)?;
    let verifying_key = VerifyingKey::from_bytes(&key_arr).map_err(|_| TrustError::MalformedKey)?;
    let sig_bytes = hex::decode(&envelope.signature).map_err(|_| TrustError::MalformedSignature)?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| TrustError::MalformedSignature)?;
    let signature = Signature::from_bytes(&sig_arr);
    let payload = signing_payload(
        envelope.schema_version,
        envelope.sequence,
        &envelope.sha256,
        &envelope.signature_key_id,
        &envelope.path,
    );
    verifying_key
        .verify(payload.as_bytes(), &signature)
        .map_err(|_| TrustError::InvalidSignature)
}

/// Validates an update-relative path: relative, forward slashes only, no traversal,
/// no scheme, bounded length and characters.
pub fn is_safe_relative_path(path: &str) -> bool {
    if path.is_empty() || path.len() > 200 || path.starts_with('/') || path.ends_with('/') {
        return false;
    }
    if path.contains('\\') || path.contains("://") || path.contains(':') {
        return false;
    }
    path.split('/').all(|seg| {
        !seg.is_empty()
            && seg != "."
            && seg != ".."
            && seg
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    })
}

#[cfg(test)]
pub mod test_support {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    pub fn test_key(seed: u8) -> (SigningKey, TrustRoot) {
        let signing = SigningKey::from_bytes(&[seed; 32]);
        let root = TrustRoot {
            key_id: format!("test-key-{seed}"),
            public_key_hex: hex::encode(signing.verifying_key().to_bytes()),
        };
        (signing, root)
    }

    pub fn signed_envelope(
        signing: &SigningKey,
        key_id: &str,
        schema_version: u32,
        sequence: u64,
        sha256: &str,
        path: &str,
    ) -> SignedEnvelope {
        let payload = signing_payload(schema_version, sequence, sha256, key_id, path);
        let sig = signing.sign(payload.as_bytes());
        SignedEnvelope {
            schema_version,
            sequence,
            sha256: sha256.to_string(),
            path: path.to_string(),
            signature_key_id: key_id.to_string(),
            signature: hex::encode(sig.to_bytes()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_signed_envelope_and_rejects_tampering() {
        let (signing, root) = test_support::test_key(1);
        let sha = "ab".repeat(32);
        let env =
            test_support::signed_envelope(&signing, &root.key_id, 1, 4, &sha, "catalog-4.json");
        assert!(verify_envelope(&env, &root).is_ok());

        let mut tampered = env.clone();
        tampered.sequence = 5;
        assert_eq!(
            verify_envelope(&tampered, &root),
            Err(TrustError::InvalidSignature)
        );

        let mut wrong_key = env.clone();
        wrong_key.signature_key_id = "other".into();
        assert_eq!(
            verify_envelope(&wrong_key, &root),
            Err(TrustError::UnknownKey)
        );
    }

    #[test]
    fn relative_path_rules() {
        assert!(is_safe_relative_path("catalog/catalog-4.json"));
        assert!(is_safe_relative_path("packs/full-7.zip"));
        for bad in [
            "",
            "../x.zip",
            "a/../../x",
            "/etc/passwd",
            "https://evil.example/x",
            "a\\b.zip",
            "C:/x",
            "packs//x.zip",
            "packs/",
        ] {
            assert!(!is_safe_relative_path(bad), "{bad} should be rejected");
        }
    }
}
