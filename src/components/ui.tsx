import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ButtonHTMLAttributes, CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Info, X, AlertTriangle, LoaderCircle } from "lucide-react";
import type { Pity } from "../lib/types";
import { guaranteeLabel, rarityLabel, rarityTier } from "../lib/format";

/* ---------------- toasts ---------------- */

type ToastKind = "info" | "success" | "error";
interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

const ToastContext = createContext<{ push: (text: string, kind?: ToastKind) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const push = useCallback((text: string, kind: ToastKind = "info") => {
    const id = nextId.current++;
    setToasts((items) => [...items.slice(-3), { id, kind, text }]);
    window.setTimeout(() => {
      setToasts((items) => items.filter((t) => t.id !== id));
    }, 5200);
  }, []);
  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === "error" ? "alert" : "status"}>
            <span className="toast-icon" aria-hidden>
              {t.kind === "success" ? <Check size={14} /> : t.kind === "error" ? <AlertTriangle size={14} /> : <Info size={14} />}
            </span>
            <span className="toast-message">{t.text}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="关闭提示"
              onClick={() => setToasts((items) => items.filter((x) => x.id !== t.id))}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) return { push: () => undefined };
  return ctx;
}

/* ---------------- buttons / primitives ---------------- */

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "sm";
  loading?: boolean;
  icon?: ReactNode;
};

export function Button({ variant = "secondary", size = "md", loading, icon, children, className = "", disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      className={`btn btn-${variant} ${size === "sm" ? "btn-sm" : ""} ${className}`}
    >
      {loading ? <LoaderCircle size={16} className="spin" aria-hidden /> : icon}
      <span>{children}</span>
    </button>
  );
}

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

interface SelectPosition {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
}

export function Select({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "请选择…",
  disabled = false,
  className = "",
  variant = "light",
  align = "start",
  minMenuWidth = 150,
  icon,
}: {
  id?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  variant?: "light" | "dark";
  align?: "start" | "end";
  minMenuWidth?: number;
  icon?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<SelectPosition | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const menu = menuRef.current;
      if (!menu) return;
      const selectedOption = menu.querySelector<HTMLButtonElement>(
        '[role="option"][aria-selected="true"]:not(:disabled)',
      );
      const firstOption = menu.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)');
      (selectedOption ?? firstOption)?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      const width = Math.min(Math.max(rect.width, minMenuWidth), Math.max(160, viewportWidth - 16));
      const menu = menuRef.current;
      const naturalHeight = Math.min((menu?.scrollHeight ?? options.length * 36) + 10, 300);
      const gap = 6;
      const margin = 8;
      const spaceBelow = viewportHeight - rect.bottom - margin - gap;
      const spaceAbove = rect.top - margin - gap;
      const openUp = spaceBelow < naturalHeight && spaceAbove > spaceBelow;
      const maxHeight = Math.max(120, Math.min(300, openUp ? spaceAbove : spaceBelow));
      const top = openUp
        ? Math.max(margin, rect.top - Math.min(naturalHeight, maxHeight) - gap)
        : rect.bottom + gap;
      let left = align === "end" ? rect.right - width : rect.left;
      left = Math.min(Math.max(margin, left), Math.max(margin, viewportWidth - width - margin));
      setPos((prev) =>
        prev &&
        prev.left === left &&
        prev.top === top &&
        prev.width === width &&
        prev.maxHeight === maxHeight
          ? prev
          : { left, top, width, maxHeight },
      );
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, align, minMenuWidth, options.length]);

  const choose = (option: SelectOption) => {
    if (option.disabled) return;
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [],
    );
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = current;
    if (event.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
    if (event.key === "ArrowUp") next = current <= 0 ? items.length - 1 : current - 1;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = items.length - 1;
    items[next]?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={rootRef}
      className={`custom-select ${variant === "dark" ? "is-dark" : ""} ${open ? "is-open" : ""} ${className}`.trim()}
    >
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="custom-select-trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (disabled) return;
          if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {icon && <span className="custom-select-leading" aria-hidden>{icon}</span>}
        <span className={`custom-select-value ${selected ? "" : "is-placeholder"}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown size={14} className="custom-select-chevron" aria-hidden />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel}
            className={`custom-select-menu ${variant === "dark" ? "is-dark" : ""}`}
            style={{
              left: pos?.left ?? 0,
              top: pos?.top ?? 0,
              width: pos?.width ?? minMenuWidth,
              maxHeight: pos?.maxHeight ?? 300,
              visibility: pos ? "visible" : "hidden",
            }}
            onKeyDown={onMenuKeyDown}
          >
            {options.map((option) => {
              const isSelected = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  className={`custom-select-option ${isSelected ? "is-selected" : ""}`}
                  title={option.label}
                  onClick={() => choose(option)}
                >
                  <span>{option.label}</span>
                  {isSelected && <Check size={14} aria-hidden />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function Spinner({ label = "加载中" }: { label?: string }) {
  return (
    <div className="loading-block" role="status" aria-live="polite">
      <LoaderCircle size={20} className="spin" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function PageHeader({ title, meta, actions }: { title: string; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-heading">
        <h1 className="page-title">{title}</h1>
        {meta && <div className="page-meta">{meta}</div>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function SectionHeading({ id, title, actions, icon }: { id?: string; title: string; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="section-heading">
      <h2 id={id}>
        {icon && <span className="section-heading-icon" aria-hidden="true">{icon}</span>}
        {title}
      </h2>
      {actions && <div className="section-actions">{actions}</div>}
    </div>
  );
}

/* ---------------- popovers / menus ---------------- */

export function InfoHint({ label, children, align = "start" }: { label: string; children: ReactNode; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <span className={`info-hint ${align === "end" ? "is-end" : ""}`} ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        className="info-hint-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <Info size={13} aria-hidden />
      </button>
      {open && (
        <span id={id} role="tooltip" className="info-hint-pop">
          {children}
        </span>
      )}
    </span>
  );
}

export function ActionMenu({
  label,
  icon,
  align = "end",
  variant = "secondary",
  size = "sm",
  disabled,
  children,
}: {
  label: string;
  icon?: ReactNode;
  align?: "start" | "end";
  variant?: "primary" | "secondary" | "ghost";
  size?: "md" | "sm";
  disabled?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={`action-menu ${align === "start" ? "is-start" : ""}`} ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        className={`btn btn-${variant} ${size === "sm" ? "btn-sm" : ""} action-menu-trigger`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        {icon}
        <span>{label}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div
          className="action-menu-pop"
          role="menu"
          aria-label={label}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest('[role="menuitem"]')) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  title,
  description,
  icon,
  disabled,
  onSelect,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <button type="button" role="menuitem" className="menu-item" disabled={disabled} onClick={onSelect}>
      {icon && <span className="menu-item-icon" aria-hidden>{icon}</span>}
      <span className="menu-item-copy">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
    </button>
  );
}

/* ---------------- rarity labels ---------------- */

export function RarityLabel({
  quality,
  variant = "inline",
  className = "",
}: {
  quality: number | null | undefined;
  variant?: "inline" | "cover";
  className?: string;
}) {
  const tier = rarityTier(quality);
  const label = typeof quality === "number" ? rarityLabel(quality) : "未知星级";
  return (
    <span
      className={`rarity-label ${variant === "cover" ? "rarity-label-cover" : ""} ${className}`.trim()}
      data-rarity={tier}
    >
      {label}
    </span>
  );
}

export function ResourceBadge({
  quality,
  standard = false,
  variant = "inline",
  className = "",
}: {
  quality: number | null | undefined;
  standard?: boolean;
  variant?: "inline" | "cover";
  className?: string;
}) {
  const value = typeof quality === "number" ? quality : 0;
  const badge = value >= 5
    ? standard
      ? { label: "常驻", tone: "standard" }
      : { label: "限定", tone: "limited" }
    : value === 3
      ? { label: "常驻", tone: "3" }
      : { label: "常驻", tone: "4" };
  return (
    <span
      className={`resource-badge tone-${badge.tone} ${variant === "cover" ? "resource-badge-cover" : ""} ${className}`.trim()}
    >
      {badge.label}
    </span>
  );
}

/* ---------------- pity gauge ---------------- */

export function PityGauge({ pity, size = "md", className = "" }: { pity: Pity; size?: "sm" | "md"; className?: string }) {
  const px = size === "sm" ? 92 : 132;
  const stroke = size === "sm" ? 7 : 9;
  const r = (px - stroke) / 2;
  const c = 2 * Math.PI * r;
  const hard = pity.hardPity;
  const current = pity.current;
  const confirmed = pity.ruleStatus === "confirmed";
  const canDrawRing = confirmed && current !== null && hard !== null && hard > 0;
  const pct = canDrawRing ? Math.min(1, Math.max(0, (current as number) / (hard as number))) : 0;

  let center = "—";
  let caption = "尚无记录";
  let unit = "";
  let aria = "";

  if (!confirmed) {
    caption = "暂未统计";
    aria = "保底暂未统计";
  } else if (canDrawRing) {
    const distance = pity.distance ?? Math.max(0, (hard as number) - (current as number));
    center = String(distance);
    unit = "抽";
    caption = "距保底";
    aria = `距五星保底还有 ${distance} 抽，当前已抽 ${current} 抽，硬保底 ${hard} 抽${pity.guarantee ? `，${guaranteeLabel(pity.guarantee)}` : ""}`;
  } else if (pity.minimum !== null) {
    center = `≥${pity.minimum}`;
    caption = "保底至少";
    aria = `保底进度无法精确确定，至少已抽 ${pity.minimum} 抽`;
  } else {
    aria = "该保底组暂无记录";
  }

  return (
    <div className={`pity-gauge pity-${size} ${!confirmed ? "is-unknown" : ""} ${className}`} role="img" aria-label={aria}>
      <div className="pity-ring" style={{ width: px, height: px }}>
        <svg viewBox={`0 0 ${px} ${px}`} aria-hidden focusable="false">
          <circle
            cx={px / 2}
            cy={px / 2}
            r={r}
            fill="none"
            stroke="currentColor"
            className="pity-track"
            strokeWidth={stroke}
            strokeDasharray={canDrawRing ? undefined : "3 6"}
            strokeLinecap={canDrawRing ? "round" : "butt"}
          />
          {canDrawRing && (
            <circle
              cx={px / 2}
              cy={px / 2}
              r={r}
              fill="none"
              stroke="currentColor"
              className="pity-fill"
              strokeWidth={stroke}
              strokeDasharray={`${c * pct} ${c}`}
              strokeLinecap="round"
              transform={`rotate(-90 ${px / 2} ${px / 2})`}
            />
          )}
        </svg>
        <div className="pity-center">
          <span className="pity-value">{center}</span>
          {unit && <span className="pity-unit">{unit}</span>}
        </div>
      </div>
      <div className="pity-caption">
        <strong>{caption}</strong>
        {canDrawRing && <span>已抽 {current}/{hard}</span>}
      </div>
      {confirmed && pity.guarantee && (
        <div className="pity-sub">{guaranteeLabel(pity.guarantee)}</div>
      )}
    </div>
  );
}

/* ---------------- status card ---------------- */

export function SyncStateCard({
  tone = "neutral",
  icon,
  title,
  description,
  children,
  primary,
  secondary,
}: {
  tone?: "neutral" | "info" | "amber" | "success" | "danger";
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  primary?: ReactNode;
  secondary?: ReactNode;
}) {
  return (
    <section className={`sync-state-card tone-${tone}`} aria-live="polite">
      <div className="sync-state-head">
        {icon && <div className="sync-state-icon" aria-hidden>{icon}</div>}
        <div>
          <h3>{title}</h3>
          {description && <div className="sync-state-desc">{description}</div>}
        </div>
      </div>
      {children && <div className="sync-state-body">{children}</div>}
      {(primary || secondary) && (
        <div className="sync-state-actions">
          {primary}
          {secondary}
        </div>
      )}
    </section>
  );
}

/* ---------------- notice ---------------- */

export function InlineNotice({
  tone = "neutral",
  title,
  children,
  icon,
}: {
  tone?: "neutral" | "info" | "amber" | "danger";
  title?: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className={`inline-notice tone-${tone}`} role={tone === "danger" ? "alert" : undefined}>
      {icon && <span className="notice-icon" aria-hidden>{icon}</span>}
      <div>
        {title && <strong className="notice-title">{title}</strong>}
        {children && <div className="notice-body">{children}</div>}
      </div>
    </div>
  );
}

/* ---------------- modal ---------------- */

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  width = 560,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = () =>
      node
        ? Array.from(
            node.querySelectorAll<HTMLElement>(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          )
        : [];
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector(".custom-select-menu")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !node?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    const target = focusables()[0] ?? node;
    window.setTimeout(() => target?.focus(), 0);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previous?.focus?.();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={ref}
        tabIndex={-1}
        style={{ maxWidth: width } as CSSProperties}
      >
        <button type="button" className="icon-btn modal-close" aria-label="关闭对话框" onClick={onClose}>
          <X size={18} aria-hidden />
        </button>
        <div className="modal-head">
          <h2 id={titleId} className="modal-title">{title}</h2>
        </div>
        <div className="modal-scroll">
          <div className="modal-body">{children}</div>
          {footer && <div className="modal-actions">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

export interface ImagePreview {
  src: string;
  alt: string;
  caption?: string;
  variant?: "banner" | "resource";
  kind?: "resonator" | "weapon";
  rarity?: number | null;
}

export function ImageZoomTrigger({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className="image-zoom-trigger" onClick={onClick} aria-label={label}>
      {children}
    </button>
  );
}

export function ImageLightbox({ image, onClose }: { image: ImagePreview | null; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const open = image !== null;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        closeRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    closeRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      previous?.focus?.();
    };
  }, [open]);

  if (!image) return null;
  return (
    <div
      className="image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`${image.caption ?? image.alt} 大图预览`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <button ref={closeRef} type="button" className="image-lightbox-close" aria-label="关闭大图" onClick={onClose}>
        <X size={22} aria-hidden />
      </button>
      <figure
        className={`image-lightbox-figure image-lightbox-${image.variant ?? "banner"}${image.kind ? ` is-${image.kind}` : ""}`}
        data-rarity={image.variant === "resource" ? image.rarity ?? undefined : undefined}
      >
        <img src={image.src} alt={image.alt} />
        {image.caption && <figcaption>{image.caption}</figcaption>}
      </figure>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = "确认",
  cancelLabel = "取消",
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
  extraAction,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  extraAction?: ReactNode;
}) {
  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onCancel}
      title={title}
      footer={
        <>
          {extraAction}
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={danger ? "danger" : "primary"} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="confirm-body">{children}</div>
    </Modal>
  );
}

/* ---------------- steps ---------------- */

export function StepIndicator({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="stepper" aria-label="进度">
      {steps.map((label, index) => {
        const state = index < current ? "done" : index === current ? "current" : "todo";
        return (
          <li key={label} className={`step step-${state}`} aria-current={state === "current" ? "step" : undefined}>
            <span className="step-index" aria-hidden>
              {state === "done" ? <Check size={14} /> : index + 1}
            </span>
            <span className="step-label">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/* ---------------- empty state ---------------- */

export function SelfDrawnArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 360 220" className={`self-art ${className}`} aria-hidden focusable="false">
      <defs>
        <radialGradient id="artGlow" cx="50%" cy="45%" r="60%">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="60%" stopColor="var(--accent)" stopOpacity="0.08" />
          <stop offset="100%" stopColor="transparent" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="360" height="220" rx="24" fill="url(#artGlow)" />
      <circle cx="180" cy="104" r="74" fill="none" stroke="var(--line-strong)" strokeWidth="1" />
      <circle cx="180" cy="104" r="52" fill="none" stroke="var(--accent)" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="2 7" />
      <path d="M180 46l12 42 42 16-42 16-12 42-12-42-42-16 42-16z" fill="var(--accent)" fillOpacity="0.82" />
      <circle cx="256" cy="54" r="4" fill="var(--gold)" />
      <path d="M40 168c52-26 104-26 140-6s94 20 140-10" fill="none" stroke="var(--line-strong)" strokeWidth="1" />
    </svg>
  );
}

export function EmptyState({
  title,
  description,
  action,
  secondary,
  children,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  secondary?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="empty-state">
      <SelfDrawnArt />
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {children}
      {(action || secondary) && (
        <div className="empty-actions">
          {action}
          {secondary}
        </div>
      )}
    </section>
  );
}
