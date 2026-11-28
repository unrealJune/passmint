import {
  Badge,
  Body1,
  Button,
  Caption1,
  Card,
  CardHeader,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Spinner,
  Subtitle1,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import { AddRegular, WalletCreditCardRegular } from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import { api, assetUrl, describeError, type PassRecord } from "../api";
import { navigate } from "../router";

const STYLE_NAMES: Record<string, string> = {
  generic: "Generic",
  storeCard: "Store card",
  eventTicket: "Event ticket",
  coupon: "Coupon",
  boardingPass: "Boarding pass",
};

const useStyles = makeStyles({
  top: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: tokens.spacingHorizontalM,
    marginBottom: tokens.spacingVerticalL,
    flexWrap: "wrap",
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
    gap: tokens.spacingHorizontalL,
  },
  swatch: {
    height: "84px",
    borderRadius: tokens.borderRadiusMedium,
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    padding: tokens.spacingHorizontalM,
    overflow: "hidden",
  },
  logo: { maxHeight: "40px", maxWidth: "120px", objectFit: "contain" },
  empty: {
    display: "grid",
    justifyItems: "center",
    gap: tokens.spacingVerticalM,
    padding: "64px 16px",
    textAlign: "center",
  },
  emptyIcon: { fontSize: "48px", color: tokens.colorNeutralForeground3 },
});

export function PassList() {
  const styles = useStyles();
  const [passes, setPasses] = useState<PassRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ passes: PassRecord[] }>("/passes").then(
      (r) => setPasses(r.passes),
      (e) => setError(describeError(e)),
    );
  }, []);

  return (
    <>
      <div className={styles.top}>
        <Title2>Your passes</Title2>
        <Button appearance="primary" icon={<AddRegular />} onClick={() => navigate("/passes/new")}>
          New pass
        </Button>
      </div>
      {error && (
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      )}
      {!passes && !error && <Spinner />}
      {passes?.length === 0 && (
        <div className={styles.empty}>
          <WalletCreditCardRegular className={styles.emptyIcon} />
          <Subtitle1>No passes yet</Subtitle1>
          <Body1>
            Design a membership card, ticket or gift card, then mint it into Apple Wallet.
          </Body1>
          <Button
            appearance="primary"
            icon={<AddRegular />}
            onClick={() => navigate("/passes/new")}
          >
            Make your first pass
          </Button>
        </div>
      )}
      <div className={styles.grid}>
        {passes?.map((p) => (
          <Card
            key={p.id}
            onClick={() => navigate(`/passes/${p.id}`)}
            focusMode="off"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && navigate(`/passes/${p.id}`)}
          >
            <div
              className={styles.swatch}
              style={{
                background: p.spec.backgroundColor ?? "#112e3f",
                color: p.spec.foregroundColor ?? "#fff",
              }}
            >
              {p.spec.images.logo && (
                <img className={styles.logo} src={assetUrl(p.spec.images.logo)} alt="" />
              )}
              <Text weight="semibold" style={{ color: "inherit" }}>
                {p.spec.logoText ?? p.spec.organizationName}
              </Text>
            </div>
            <CardHeader
              header={<Text weight="semibold">{p.name}</Text>}
              description={
                <Caption1>Updated {new Date(p.updated_at).toLocaleDateString()}</Caption1>
              }
              action={<Badge appearance="tint">{STYLE_NAMES[p.spec.style] ?? p.spec.style}</Badge>}
            />
            <Caption1>{p.mint_count ? `Minted ${p.mint_count}×` : "Not minted yet"}</Caption1>
          </Card>
        ))}
      </div>
    </>
  );
}
