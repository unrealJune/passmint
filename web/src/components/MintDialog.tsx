import {
  Body1,
  Button,
  Caption1,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  MessageBar,
  MessageBarBody,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { ArrowDownloadRegular, CopyRegular } from "@fluentui/react-icons";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Mint } from "../api";

const useStyles = makeStyles({
  content: {
    display: "grid",
    gap: tokens.spacingVerticalM,
    justifyItems: "center",
    textAlign: "center",
  },
  qr: { background: "#fff", padding: "12px", borderRadius: tokens.borderRadiusLarge },
  link: { width: "100%" },
});

export function MintDialog({ mint, onClose }: { mint: Mint | null; onClose: () => void }) {
  const styles = useStyles();
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
    if (mint?.download_url)
      QRCode.toDataURL(mint.download_url, { margin: 0, width: 200 }).then(setQr);
  }, [mint]);

  const copy = async () => {
    if (!mint?.download_url) return;
    await navigator.clipboard.writeText(mint.download_url);
    setCopied(true);
  };

  return (
    <Dialog open={!!mint} onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>Pass signed</DialogTitle>
          <DialogContent className={styles.content}>
            <Body1>Scan with an iPhone camera, or open the link in Safari, then tap Add.</Body1>
            {qr && (
              <img
                className={styles.qr}
                src={qr}
                width={200}
                height={200}
                alt="QR code linking to the pass"
              />
            )}
            <Input
              className={styles.link}
              readOnly
              value={mint?.download_url ?? ""}
              contentAfter={
                <Button
                  appearance="transparent"
                  size="small"
                  icon={<CopyRegular />}
                  onClick={copy}
                  aria-label="Copy link"
                />
              }
            />
            <Caption1>
              {copied ? "Link copied. " : ""}Serial {mint?.serial}. The link works until{" "}
              {mint?.download_expires_at
                ? new Date(mint.download_expires_at).toLocaleString()
                : "it expires"}
              ; it asks for your Passmint sign-in first.
            </Caption1>
            {!!mint?.warnings?.length && (
              <MessageBar intent="warning">
                <MessageBarBody>
                  Some data was dropped while signing: {mint.warnings.join("; ")}
                </MessageBarBody>
              </MessageBar>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>
              Close
            </Button>
            <Button
              appearance="primary"
              icon={<ArrowDownloadRegular />}
              as="a"
              href={mint?.download_url}
            >
              Download .pkpass
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
