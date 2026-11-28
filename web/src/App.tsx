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
import { ArrowExitRegular, CodeRegular, WalletCreditCardFilled } from "@fluentui/react-icons";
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
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalXL}`,
    backgroundColor: tokens.colorNeutralBackground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    position: "sticky",
    top: 0,
    zIndex: 10,
    flexWrap: "wrap",
    "@media (max-width: 600px)": {
      padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalM}`,
    },
  },
  brand: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
    cursor: "pointer",
  },
  brandIcon: { color: tokens.colorBrandForeground1, fontSize: "28px" },
  spacer: { flexGrow: 1 },
  main: {
    maxWidth: "1200px",
    margin: "0 auto",
    padding: `${tokens.spacingVerticalXL} ${tokens.spacingHorizontalXL}`,
    "@media (max-width: 600px)": {
      padding: `${tokens.spacingVerticalL} ${tokens.spacingHorizontalM}`,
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
    loadMe().then(setMe, (e) => setError(describeError(e)));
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
          <Text weight="semibold" size={500}>
            Passmint
          </Text>
        </a>
        <TabList
          selectedValue={section(path)}
          onTabSelect={(_, d) => navigate(d.value === "passes" ? "/" : `/${String(d.value)}`)}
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
    </>
  );
}
