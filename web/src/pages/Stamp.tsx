import {
  Body1,
  Button,
  Caption1,
  Card,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Spinner,
  Subtitle2,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Title2,
  tokens,
} from "@fluentui/react-components";
import { ArrowUploadRegular, FolderZipRegular, LinkRegular } from "@fluentui/react-icons";
import { useEffect, useRef, useState } from "react";
import { api, describeError, type Mint } from "../api";
import { MintDialog } from "../components/MintDialog";

const useStyles = makeStyles({
  page: { display: "grid", gap: tokens.spacingVerticalL, maxWidth: "760px" },
  drop: {
    display: "grid",
    justifyItems: "center",
    gap: tokens.spacingVerticalM,
    padding: "40px 16px",
    textAlign: "center",
    border: `2px dashed ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusXLarge,
  },
  dragging: {
    border: `2px dashed ${tokens.colorBrandStroke1}`,
    backgroundColor: tokens.colorBrandBackground2,
  },
  icon: { fontSize: "40px", color: tokens.colorBrandForeground1 },
  pre: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    whiteSpace: "pre-wrap",
    margin: 0,
  },
});

export function StampPage() {
  const styles = useStyles();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minted, setMinted] = useState<Mint | null>(null);
  const [history, setHistory] = useState<Mint[]>([]);

  useEffect(() => {
    api<{ mints: Mint[] }>("/mints").then(
      (r) => setHistory(r.mints.filter((m) => m.source === "stamp")),
      () => {},
    );
  }, []);

  const stamp = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const { mint } = await api<{ mint: Mint }>("/stamp", {
        method: "POST",
        body: file,
        headers: { "content-type": "application/zip" },
      });
      setMinted(mint);
      setHistory((h) => [mint, ...h]);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const openMint = async (mint: Mint) => {
    try {
      const link = await api<{ download_url: string; download_expires_at: string }>(
        `/mints/${mint.id}/link`,
        { method: "POST" },
      );
      setMinted({ ...mint, ...link, warnings: [] });
    } catch (e) {
      setError(describeError(e));
    }
  };

  return (
    <div className={styles.page}>
      <Title2>Stamp a prepared pass</Title2>
      <Body1>
        Already have a pass.json and images, or a pass from another tool? Zip the <code>.pass</code>{" "}
        folder (or its contents) and drop it here. Passmint keeps everything you wrote, swaps in its
        own pass type and team identifiers, removes <code>webServiceURL</code>, rebuilds the
        manifest and signs it. An existing <code>.pkpass</code> works too.
      </Body1>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop is a shortcut; Choose file is the accessible path */}
      <div
        className={`${styles.drop} ${dragging ? styles.dragging : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void stamp(e.dataTransfer.files[0]);
        }}
      >
        {busy ? <Spinner label="Signing" /> : <FolderZipRegular className={styles.icon} />}
        <Body1>Drop a .zip or .pkpass here</Body1>
        <Button
          appearance="primary"
          icon={<ArrowUploadRegular />}
          onClick={() => input.current?.click()}
          disabled={busy}
        >
          Choose file
        </Button>
        <input
          ref={input}
          type="file"
          accept=".zip,.pkpass,application/zip,application/vnd.apple.pkpass"
          hidden
          onChange={(e) => {
            void stamp(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}
      <Card>
        <Subtitle2>What the bundle needs</Subtitle2>
        <pre className={styles.pre}>{`MyPass.pass/
  pass.json        serialNumber, organizationName, description and a style key
                   (generic, storeCard, eventTicket, coupon or boardingPass)
  icon.png         required (icon@2x.png / icon@3x.png also fine)
  logo@2x.png ...  optional art, used as-is
  en.lproj/...     optional localizations`}</pre>
        <Caption1>
          Agents can do the same through the MCP stamp_pass tool or POST /api/v1/stamp.
        </Caption1>
      </Card>
      {history.length > 0 && (
        <Card>
          <Subtitle2>Stamped passes</Subtitle2>
          <Table size="small" aria-label="Stamped passes">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Description</TableHeaderCell>
                <TableHeaderCell>Serial</TableHeaderCell>
                <TableHeaderCell>Signed</TableHeaderCell>
                <TableHeaderCell />
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.map((m) => (
                <TableRow key={m.id}>
                  <TableCell>{m.description}</TableCell>
                  <TableCell>{m.serial}</TableCell>
                  <TableCell>{new Date(m.created_at).toLocaleString()}</TableCell>
                  <TableCell>
                    <Button
                      size="small"
                      appearance="subtle"
                      icon={<LinkRegular />}
                      onClick={() => openMint(m)}
                    >
                      Link
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      <MintDialog mint={minted} onClose={() => setMinted(null)} />
    </div>
  );
}
