import {
  Body1,
  Button,
  Caption1,
  Card,
  Field,
  Input,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  makeStyles,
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
import { AddRegular, CopyRegular, DeleteRegular } from "@fluentui/react-icons";
import { useCallback, useEffect, useState } from "react";
import { type ApiToken, api, describeError, type Me } from "../api";

const useStyles = makeStyles({
  page: { display: "grid", gap: tokens.spacingVerticalL, maxWidth: "860px" },
  card: { display: "grid", gap: tokens.spacingVerticalM, padding: tokens.spacingHorizontalL },
  code: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    backgroundColor: tokens.colorNeutralBackground3,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingHorizontalM,
    margin: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  row: { display: "flex", gap: tokens.spacingHorizontalS, alignItems: "end", flexWrap: "wrap" },
});

function Copyable({ text }: { text: string }) {
  const styles = useStyles();
  const [copied, setCopied] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <pre className={styles.code}>{text}</pre>
      <Button
        size="small"
        appearance="subtle"
        icon={<CopyRegular />}
        style={{ position: "absolute", top: 4, right: 4 }}
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : ""}
      </Button>
    </div>
  );
}

export function ConnectPage({ me }: { me: Me }) {
  const styles = useStyles();
  const [tokensList, setTokens] = useState<ApiToken[]>([]);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const origin = new URL(me.mcp_url).origin;

  const refresh = useCallback(
    () =>
      api<{ tokens: ApiToken[] }>("/tokens").then(
        (r) => setTokens(r.tokens),
        (e) => setError(describeError(e)),
      ),
    [],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = async () => {
    try {
      const { token } = await api<{ token: string }>("/tokens", {
        method: "POST",
        body: JSON.stringify({ name: name || "token" }),
      });
      setFresh(token);
      setName("");
      void refresh();
    } catch (e) {
      setError(describeError(e));
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`/tokens/${id}`, { method: "DELETE" });
      void refresh();
    } catch (e) {
      setError(describeError(e));
    }
  };

  return (
    <div className={styles.page}>
      <Title2>Connect agents and scripts</Title2>
      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}

      <Card className={styles.card}>
        <Subtitle2>MCP server</Subtitle2>
        <Body1>
          Agents connect to <code>{me.mcp_url}</code> and sign in with your Authentik account the
          first time (OAuth, with an approval screen here). Seven tools: upload_file, list_assets,
          save_pass, list_passes, mint_pass, stamp_pass and delete.
        </Body1>
        <Caption1>Claude Code</Caption1>
        <Copyable text={`claude mcp add --transport http passmint ${me.mcp_url}`} />
        <Caption1>
          Claude.ai or the Claude apps: Settings → Connectors → Add custom connector, with this URL.
          Leave the OAuth fields empty.
        </Caption1>
        <Copyable text={me.mcp_url} />
        <Caption1>
          Other clients that only take a static token can send an API token from below as{" "}
          <code>Authorization: Bearer pm_…</code>.
        </Caption1>
      </Card>

      <Card className={styles.card}>
        <Subtitle2>REST API</Subtitle2>
        <Body1>Same features over plain HTTP. Authenticate with an API token.</Body1>
        <Copyable
          text={`TOKEN=pm_...
# upload an image
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: image/png" \\
  --data-binary @icon.png "${origin}/api/v1/assets?kind=image&filename=icon.png"
# save a design, then mint it
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\
  -d @pass.json ${origin}/api/v1/passes          # {"name": "...", "spec": {...}}
curl -X POST -H "Authorization: Bearer $TOKEN" ${origin}/api/v1/passes/PASS_ID/mint
# or stamp a prepared bundle in one go
curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/zip" \\
  --data-binary @MyPass.zip ${origin}/api/v1/stamp`}
        />
      </Card>

      <Card className={styles.card}>
        <Subtitle2>API tokens</Subtitle2>
        {fresh && (
          <MessageBar intent="success">
            <MessageBarBody>
              <MessageBarTitle>Copy this token now</MessageBarTitle>
              It is shown once. Anyone holding it can make passes as you.
              <Copyable text={fresh} />
            </MessageBarBody>
          </MessageBar>
        )}
        <div className={styles.row}>
          <Field label="Name" style={{ flexGrow: 1 }}>
            <Input value={name} onChange={(_, d) => setName(d.value)} placeholder="laptop script" />
          </Field>
          <Button appearance="primary" icon={<AddRegular />} onClick={create}>
            Create token
          </Button>
        </div>
        {tokensList.length > 0 && (
          <Table size="small" aria-label="API tokens">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Name</TableHeaderCell>
                <TableHeaderCell>Created</TableHeaderCell>
                <TableHeaderCell>Last used</TableHeaderCell>
                <TableHeaderCell />
              </TableRow>
            </TableHeader>
            <TableBody>
              {tokensList.map((t) => (
                <TableRow key={t.id}>
                  <TableCell>{t.name}</TableCell>
                  <TableCell>{new Date(t.created_at).toLocaleDateString()}</TableCell>
                  <TableCell>
                    {t.last_used_at ? new Date(t.last_used_at).toLocaleString() : "Never"}
                  </TableCell>
                  <TableCell>
                    <Button
                      size="small"
                      appearance="subtle"
                      icon={<DeleteRegular />}
                      onClick={() => remove(t.id)}
                      aria-label={`Revoke ${t.name}`}
                    >
                      Revoke
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <Card className={styles.card}>
        <Subtitle2>Signing identity</Subtitle2>
        <Body1>
          Passes are signed as <code>{me.signer.pass_type_id}</code> (team {me.signer.team_id}). The
          certificate expires {new Date(me.signer.expires_at).toLocaleDateString()}.
        </Body1>
      </Card>
    </div>
  );
}
