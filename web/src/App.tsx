import {
  Avatar,
  Button,
  Menu,
  MenuItem,
  MenuList,
  MenuPopover,
  MenuTrigger,
  MessageBar,
  MessageBarBody,
  makeStyles,
  Spinner,
  Tab,
  TabList,
  Text,
  tokens,
} from "@fluentui/react-components";
import {
  ArrowExitRegular,
  CodeRegular,
  DocumentSignatureFilled,
  DocumentSignatureRegular,
  PlugConnectedFilled,
  PlugConnectedRegular,
  WalletCreditCardFilled,
  WalletCreditCardRegular,
} from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import { describeError, loadMe, type Me } from "./api";
import { ConnectPage } from "./pages/Connect";
import { PassEditor } from "./pages/PassEditor";
import { PassList } from "./pages/PassList";
import { StampPage } from "./pages/Stamp";
import { navigate, usePath } from "./router";

/** Override at build time (VITE_SOURCE_URL) if you deploy a modified version. */
const SOURCE_URL = import.meta.env.VITE_SOURCE_URL ?? "https://github.com/unrealJune/passmint";

const useStyles = makeStyles({
  header: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalL,
    // Installed on a phone the header runs under the status bar, so it pads by the safe area.
    paddingTop: `calc(${tokens.spacingVerticalS} + env(safe-area-inset-top))`,
    paddingBottom: tokens.spacingVerticalS,
    paddingLeft: `calc(${tokens.spacingHorizontalXL} + env(safe-area-inset-left))`,
    paddingRight: `calc(${tokens.spacingHorizontalXL} + env(safe-area-inset-right))`,
    // Shoreline's island material: translucent ground, blur, a hairline edge.
    backgroundColor: `color-mix(in srgb, ${tokens.colorNeutralBackground1} 82%, transparent)`,
    backdropFilter: "blur(16px) saturate(1.2)",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    position: "sticky",
    top: 0,
    zIndex: 10,
    flexWrap: "wrap",
    "@media (max-width: 600px)": {
      paddingLeft: `calc(${tokens.spacingHorizontalM} + env(safe-area-inset-left))`,
      paddingRight: `calc(${tokens.spacingHorizontalM} + env(safe-area-inset-right))`,
    },
  },
  brand: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    cursor: "pointer",
    color: "inherit",
    textDecoration: "none",
  },
  brandIcon: { color: tokens.colorBrandForeground1, fontSize: "28px" },
  brandName: { color: tokens.colorNeutralForeground1, letterSpacing: "0.01em" },
  spacer: { flexGrow: 1 },
  topTabs: { "@media (max-width: 600px)": { display: "none" } },
  // On a phone the sections move to a bottom tab bar, the way an installed app reads.
  bottomBar: {
    display: "none",
    "@media (max-width: 600px)": {
      display: "flex",
      justifyContent: "space-around",
      position: "fixed",
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 10,
      paddingBottom: "env(safe-area-inset-bottom)",
      backgroundColor: `color-mix(in srgb, ${tokens.colorNeutralBackground1} 86%, transparent)`,
      backdropFilter: "blur(16px) saturate(1.2)",
      borderTop: `1px solid ${tokens.colorNeutralStroke2}`,
    },
  },
  bottomTab: { flexGrow: 1, justifyContent: "center", minHeight: "52px" },
  main: {
    maxWidth: "1200px",
    margin: "0 auto",
    padding: `${tokens.spacingVerticalXL} ${tokens.spacingHorizontalXL}`,
    paddingBottom: `calc(${tokens.spacingVerticalXXXL} + env(safe-area-inset-bottom))`,
    "@media (max-width: 600px)": {
      padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalM}`,
      // Clear the bottom tab bar.
      paddingBottom: `calc(${tokens.spacingVerticalXXXL} + 52px + env(safe-area-inset-bottom))`,
    },
  },
  center: { display: "grid", placeItems: "center", minHeight: "60vh" },
});

function section(path: string): "passes" | "stamp" | "connect" {
  if (path.startsWith("/stamp")) return "stamp";
  if (path.startsWith("/connect")) return "connect";
  return "passes";
}

export function App() {
  const styles = useStyles();
  const path = usePath();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadMe().then(setMe, (e) =>
      setError(
        navigator.onLine
          ? describeError(e)
          : "You're offline. Passmint needs a connection to sign in and mint passes.",
      ),
    );
  }, []);

  if (error) {
    return (
      <div className={styles.center}>
        <MessageBar intent="error">
          <MessageBarBody>{error}</MessageBarBody>
        </MessageBar>
      </div>
    );
  }
  if (!me) {
    return (
      <div className={styles.center}>
        <Spinner label="Loading Passmint" />
      </div>
    );
  }

  const passMatch = /^\/passes\/([^/]+)$/.exec(path);
  let page: React.ReactNode;
  if (passMatch?.[1])
    page = <PassEditor key={passMatch[1]} passId={passMatch[1] === "new" ? null : passMatch[1]} />;
  else if (path.startsWith("/stamp")) page = <StampPage />;
  else if (path.startsWith("/connect")) page = <ConnectPage me={me} />;
  else page = <PassList />;

  const goTo = (value: unknown) => navigate(value === "passes" ? "/" : `/${String(value)}`);
  const current = section(path);

  const logout = () => {
    const form = document.createElement("form");
    form.method = "post";
    form.action = "/auth/logout";
    document.body.append(form);
    form.submit();
  };

  return (
    <>
      <header className={styles.header}>
        <a
          className={styles.brand}
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
          }}
        >
          <WalletCreditCardFilled className={styles.brandIcon} />
          <Text weight="semibold" size={500} className={styles.brandName}>
            Passmint
          </Text>
        </a>
        <TabList
          className={styles.topTabs}
          selectedValue={current}
          onTabSelect={(_, d) => goTo(d.value)}
        >
          <Tab value="passes">Passes</Tab>
          <Tab value="stamp">Stamp</Tab>
          <Tab value="connect">Connect</Tab>
        </TabList>
        <div className={styles.spacer} />
        <Menu>
          <MenuTrigger disableButtonEnhancement>
            <Button
              appearance="subtle"
              icon={<Avatar name={me.user.name ?? me.user.username} size={28} />}
            >
              {me.user.username}
            </Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              {/* AGPL-3.0 section 13: network users are offered the source. */}
              <MenuItem
                icon={<CodeRegular />}
                onClick={() => window.open(SOURCE_URL, "_blank", "noopener")}
              >
                Source code (AGPL)
              </MenuItem>
              <MenuItem icon={<ArrowExitRegular />} onClick={logout}>
                Sign out
              </MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
      </header>
      <main className={styles.main}>{page}</main>
      <nav className={styles.bottomBar} aria-label="Sections">
        <TabList
          selectedValue={current}
          onTabSelect={(_, d) => goTo(d.value)}
          vertical={false}
          size="large"
          style={{ width: "100%" }}
        >
          <Tab
            className={styles.bottomTab}
            value="passes"
            icon={current === "passes" ? <WalletCreditCardFilled /> : <WalletCreditCardRegular />}
          >
            Passes
          </Tab>
          <Tab
            className={styles.bottomTab}
            value="stamp"
            icon={current === "stamp" ? <DocumentSignatureFilled /> : <DocumentSignatureRegular />}
          >
            Stamp
          </Tab>
          <Tab
            className={styles.bottomTab}
            value="connect"
            icon={current === "connect" ? <PlugConnectedFilled /> : <PlugConnectedRegular />}
          >
            Connect
          </Tab>
        </TabList>
      </nav>
    </>
  );
}
