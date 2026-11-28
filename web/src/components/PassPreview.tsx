import { makeStyles, tokens } from "@fluentui/react-components";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { assetUrl, type Field, type PassSpec } from "../api";

const useStyles = makeStyles({
  card: {
    width: "100%",
    maxWidth: "340px",
    borderRadius: "14px",
    overflow: "hidden",
    boxShadow: tokens.shadow16,
    fontFamily: "-apple-system, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif",
    position: "relative",
  },
  bg: {
    position: "absolute",
    inset: 0,
    backgroundSize: "cover",
    backgroundPosition: "center",
    filter: "blur(12px)",
    transform: "scale(1.2)",
    opacity: 0.85,
  },
  content: { position: "relative", padding: "12px 14px 16px" },
  top: { display: "flex", alignItems: "center", gap: "8px", minHeight: "36px" },
  logo: { maxHeight: "32px", maxWidth: "110px", objectFit: "contain" },
  logoText: {
    fontSize: "16px",
    fontWeight: 600,
    flexGrow: 1,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  row: { display: "flex", gap: "14px", marginTop: "10px", flexWrap: "wrap" },
  field: { minWidth: 0, flex: "1 1 0" },
  label: { fontSize: "10px", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" },
  value: { fontSize: "15px", overflowWrap: "anywhere" },
  primaryValue: { fontSize: "26px", fontWeight: 300, lineHeight: 1.15, overflowWrap: "anywhere" },
  strip: {
    width: "100%",
    display: "block",
    aspectRatio: "375 / 123",
    objectFit: "cover",
    margin: "10px -14px 0",
    maxWidth: "calc(100% + 28px)",
  },
  thumb: { width: "64px", height: "64px", objectFit: "contain", float: "right", marginLeft: "8px" },
  barcode: { marginTop: "18px", display: "grid", justifyItems: "center", gap: "4px" },
  codeBox: {
    background: "#fff",
    borderRadius: "6px",
    padding: "8px",
    display: "grid",
    placeItems: "center",
    color: "#000",
  },
  linear: {
    width: "220px",
    height: "56px",
    background:
      "repeating-linear-gradient(90deg,#000 0 2px,#fff 2px 4px,#000 4px 5px,#fff 5px 8px)",
  },
  footer: { width: "100%", maxHeight: "20px", objectFit: "contain", marginTop: "10px" },
});

function FieldView({
  f,
  primary,
  labelColor,
}: {
  f: Field;
  primary?: boolean;
  labelColor?: string;
}) {
  const styles = useStyles();
  return (
    <div
      className={styles.field}
      style={{
        textAlign:
          f.textAlignment === "right" ? "right" : f.textAlignment === "center" ? "center" : "left",
      }}
    >
      {f.label && (
        <div className={styles.label} style={{ color: labelColor }}>
          {f.label}
        </div>
      )}
      <div className={primary ? styles.primaryValue : styles.value}>{f.value || " "}</div>
    </div>
  );
}

function Barcode({ spec }: { spec: PassSpec }) {
  const styles = useStyles();
  const [qr, setQr] = useState<string | null>(null);
  const b = spec.barcode;
  useEffect(() => {
    if (b && (b.format === "qr" || b.format === "aztec") && b.message) {
      QRCode.toDataURL(b.message, { margin: 0, width: 140 }).then(setQr, () => setQr(null));
    } else setQr(null);
  }, [b]);
  if (!b?.message) return null;
  return (
    <div className={styles.barcode}>
      <div className={styles.codeBox}>
        {qr ? (
          <img src={qr} width={140} height={140} alt="QR code preview" />
        ) : (
          <div className={styles.linear} role="img" aria-label={`${b.format} barcode preview`} />
        )}
        {b.altText && <div style={{ fontSize: 12, marginTop: 4 }}>{b.altText}</div>}
      </div>
    </div>
  );
}

/** An approximation of how Wallet lays out the front of the pass, for live feedback while editing. */
export function PassPreview({ spec }: { spec: PassSpec }) {
  const styles = useStyles();
  const fg = spec.foregroundColor ?? "#000000";
  const bgColor = spec.backgroundColor ?? "#ffffff";
  const labelColor = spec.labelColor ?? fg;
  const imgs = spec.images;
  const showBackground = spec.style === "eventTicket" && imgs.background;
  const fields = (list?: Field[], primary = false) =>
    (list ?? []).map((f, i) => (
      <FieldView key={`${f.key ?? f.label}-${i}`} f={f} primary={primary} labelColor={labelColor} />
    ));

  return (
    <div
      className={styles.card}
      style={{ background: bgColor, color: fg }}
      role="figure"
      aria-label="Pass preview"
    >
      {showBackground && imgs.background && (
        <div
          className={styles.bg}
          style={{ backgroundImage: `url(${assetUrl(imgs.background)})` }}
        />
      )}
      <div className={styles.content}>
        <div className={styles.top}>
          {imgs.logo && <img className={styles.logo} src={assetUrl(imgs.logo)} alt="" />}
          <div className={styles.logoText}>{spec.logoText}</div>
          {fields(spec.headerFields)}
        </div>
        {imgs.strip && ["storeCard", "coupon", "eventTicket"].includes(spec.style) && (
          <img className={styles.strip} src={assetUrl(imgs.strip)} alt="" />
        )}
        <div className={styles.row}>
          {imgs.thumbnail && ["generic", "eventTicket"].includes(spec.style) && (
            <img className={styles.thumb} src={assetUrl(imgs.thumbnail)} alt="" />
          )}
          {fields(spec.primaryFields, true)}
        </div>
        {!!spec.secondaryFields?.length && (
          <div className={styles.row}>{fields(spec.secondaryFields)}</div>
        )}
        {!!spec.auxiliaryFields?.length && (
          <div className={styles.row}>{fields(spec.auxiliaryFields)}</div>
        )}
        {imgs.footer && spec.style === "boardingPass" && (
          <img className={styles.footer} src={assetUrl(imgs.footer)} alt="" />
        )}
        <Barcode spec={spec} />
      </div>
    </div>
  );
}
