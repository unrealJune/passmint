import { Button, Caption1, makeStyles, Spinner, Text, tokens } from "@fluentui/react-components";
import { ArrowUploadRegular, DismissRegular, ImageRegular } from "@fluentui/react-icons";
import { useRef, useState } from "react";
import { assetUrl, describeError, type ImageSlot, uploadImage } from "../api";

const HINTS: Record<ImageSlot, string> = {
  icon: "Required. Square, shown on the lock screen and in notifications.",
  logo: "Top-left of the pass. Wide, transparent PNG works best.",
  strip: "Wide banner behind the primary fields.",
  thumbnail: "Small square image beside the fields (photos, avatars).",
  background: "Blurred behind the whole event ticket.",
  footer: "Thin image above the barcode on boarding passes.",
};

const useStyles = makeStyles({
  slot: {
    display: "grid",
    gridTemplateColumns: "56px 1fr auto",
    alignItems: "center",
    gap: tokens.spacingHorizontalM,
    padding: tokens.spacingVerticalS,
    borderRadius: tokens.borderRadiusMedium,
    border: `1px dashed ${tokens.colorNeutralStroke1}`,
  },
  dragging: {
    border: `1px dashed ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorBrandBackground2,
  },
  thumb: {
    width: "56px",
    height: "56px",
    borderRadius: tokens.borderRadiusMedium,
    objectFit: "contain",
    backgroundColor: tokens.colorNeutralBackground3,
    display: "grid",
    placeItems: "center",
    color: tokens.colorNeutralForeground3,
    fontSize: "24px",
  },
  text: { display: "grid", minWidth: 0 },
  actions: { display: "flex", gap: tokens.spacingHorizontalXS },
});

export function ImageSlotPicker({
  slot,
  value,
  onChange,
  onError,
}: {
  slot: ImageSlot;
  value?: string;
  onChange: (assetId: string | undefined) => void;
  onError: (message: string) => void;
}) {
  const styles = useStyles();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const { asset } = await uploadImage(file, file.name || `${slot}.png`);
      onChange(asset.id);
    } catch (error) {
      onError(`${slot}: ${describeError(error)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop is a shortcut; the Upload button is the accessible path
    <div
      className={`${styles.slot} ${dragging ? styles.dragging : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void upload(e.dataTransfer.files[0]);
      }}
    >
      {value ? (
        <img className={styles.thumb} src={assetUrl(value)} alt={`Current ${slot}`} />
      ) : (
        <div className={styles.thumb}>{busy ? <Spinner size="tiny" /> : <ImageRegular />}</div>
      )}
      <div className={styles.text}>
        <Text weight="semibold" style={{ textTransform: "capitalize" }}>
          {slot}
        </Text>
        <Caption1>{HINTS[slot]}</Caption1>
      </div>
      <div className={styles.actions}>
        <Button
          icon={<ArrowUploadRegular />}
          size="small"
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          {value ? "Replace" : "Upload"}
        </Button>
        {value && (
          <Button
            icon={<DismissRegular />}
            size="small"
            appearance="subtle"
            aria-label={`Remove ${slot}`}
            onClick={() => onChange(undefined)}
          />
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/heic,image/svg+xml"
        hidden
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}
