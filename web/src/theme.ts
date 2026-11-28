/**
 * Fluent 2 themes in the Shoreline design system.
 *
 * Fluent supplies the components, behaviour and accessibility; Shoreline supplies the look:
 * one ocean hue family, hairline edges, near-square corners, Fira Sans and JetBrains Mono.
 * Dark is Shoreline's "night" ocean ground; light is its "paper" daybreak ground.
 */
import "@fontsource/fira-sans/latin-400.css";
import "@fontsource/fira-sans/latin-500.css";
import "@fontsource/fira-sans/latin-600.css";
import "@fontsource/fira-sans/latin-700.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import {
  type BrandVariants,
  createDarkTheme,
  createLightTheme,
  type Theme,
} from "@fluentui/react-components";

/** The ocean ramp, abyss (#112E3F) through foam (#A8DDD2) and spray, stretched to Fluent's 16 steps. */
const ocean: BrandVariants = {
  10: "#050d12",
  20: "#0a161e",
  30: "#0d2230",
  40: "#112e3f",
  50: "#173c4e",
  60: "#1e4a5c",
  70: "#28586a",
  80: "#116b73",
  90: "#2e8f93",
  100: "#468287",
  110: "#5f9d9b",
  120: "#80b8ae",
  130: "#94cbc0",
  140: "#a8ddd2",
  150: "#cbeee5",
  160: "#e6f6f1",
};

const shared: Partial<Theme> = {
  fontFamilyBase: "'Fira Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  fontFamilyMonospace: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
  fontFamilyNumeric: "'Fira Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  // Shoreline's web layer is nearly square: 3px chips, 4px panels, 6px boards.
  borderRadiusSmall: "3px",
  borderRadiusMedium: "4px",
  borderRadiusLarge: "6px",
  borderRadiusXLarge: "6px",
  // One entrance curve for everything that moves.
  curveDecelerateMax: "cubic-bezier(0.16, 1, 0.3, 1)",
  curveDecelerateMid: "cubic-bezier(0.16, 1, 0.3, 1)",
};

const nightBase = createDarkTheme(ocean);
export const shorelineNight: Theme = {
  ...nightBase,
  ...shared,
  // Surfaces: the page is #0a161e, panels sit just above it, hairlines carry the edge.
  colorNeutralBackground1: "#0e1c26",
  colorNeutralBackground1Hover: "#13252f",
  colorNeutralBackground1Pressed: "#0b1820",
  colorNeutralBackground1Selected: "#13252f",
  colorNeutralBackground2: "#0b1720",
  colorNeutralBackground3: "#0a161e",
  colorNeutralBackground4: "#08131a",
  colorSubtleBackgroundHover: "rgba(128, 184, 174, 0.08)",
  colorSubtleBackgroundPressed: "rgba(128, 184, 174, 0.14)",
  colorSubtleBackgroundSelected: "rgba(128, 184, 174, 0.14)",
  colorNeutralCardBackground: "#0e1c26",
  colorNeutralCardBackgroundHover: "#112330",
  colorNeutralCardBackgroundPressed: "#0b1820",
  // Ink: one warm bone stepped down; every step holds 4.5:1 on the panels.
  colorNeutralForeground1: "#cfd9ca",
  colorNeutralForeground1Hover: "#f2f5ec",
  colorNeutralForeground1Pressed: "#f2f5ec",
  colorNeutralForeground2: "#b2bdb0",
  colorNeutralForeground2Hover: "#a8ddd2",
  colorNeutralForeground2Pressed: "#a8ddd2",
  colorNeutralForeground2BrandHover: "#a8ddd2",
  colorNeutralForeground2BrandPressed: "#a8ddd2",
  colorNeutralForeground2BrandSelected: "#a8ddd2",
  colorNeutralForeground3: "#8f9c94",
  colorNeutralForeground4: "#86938c",
  colorNeutralForegroundDisabled: "#55625d",
  // Lines.
  colorNeutralStroke1: "rgba(128, 184, 174, 0.34)",
  colorNeutralStroke1Hover: "rgba(168, 221, 210, 0.5)",
  colorNeutralStroke1Pressed: "rgba(168, 221, 210, 0.6)",
  colorNeutralStroke2: "rgba(128, 184, 174, 0.14)",
  colorNeutralStroke3: "rgba(128, 184, 174, 0.08)",
  colorNeutralStrokeAccessible: "#5f9d9b",
  colorNeutralStrokeAccessibleHover: "#80b8ae",
  colorNeutralStrokeAccessiblePressed: "#a8ddd2",
  colorStrokeFocus2: "#a8ddd2",
  // Accent: a prominent button is foam on dark ink, as in Shoreline.
  colorBrandBackground: "#a8ddd2",
  colorBrandBackgroundHover: "#cbeee5",
  colorBrandBackgroundPressed: "#80b8ae",
  colorBrandBackgroundSelected: "#80b8ae",
  colorCompoundBrandBackground: "#a8ddd2",
  colorCompoundBrandBackgroundHover: "#cbeee5",
  colorCompoundBrandBackgroundPressed: "#80b8ae",
  colorCompoundBrandStroke: "#a8ddd2",
  colorCompoundBrandStrokeHover: "#cbeee5",
  colorCompoundBrandStrokePressed: "#80b8ae",
  colorNeutralForegroundOnBrand: "#08131a",
  colorBrandForeground1: "#a8ddd2",
  colorBrandForeground2: "#cbeee5",
  colorBrandForegroundLink: "#a8ddd2",
  colorBrandForegroundLinkHover: "#cbeee5",
  colorBrandForegroundLinkPressed: "#80b8ae",
  colorBrandStroke1: "#80b8ae",
  colorBrandStroke2: "rgba(168, 221, 210, 0.5)",
  colorBrandBackground2: "rgba(128, 184, 174, 0.09)",
  // Status: iOS system colours, dark appearance.
  colorStatusSuccessForeground1: "#30d158",
  colorStatusWarningForeground1: "#ff9f0a",
  colorStatusDangerForeground1: "#ff6b62",
  // Two shadows only; flyouts get the panel shadow.
  shadow16: "0 12px 28px rgba(0, 7, 12, 0.22), 0 0 0 1px rgba(128, 184, 174, 0.14)",
  shadow28: "0 12px 28px rgba(0, 7, 12, 0.32), 0 0 0 1px rgba(128, 184, 174, 0.14)",
  shadow64: "0 14px 28px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(128, 184, 174, 0.14)",
};

const paperBase = createLightTheme(ocean);
export const shorelinePaper: Theme = {
  ...paperBase,
  ...shared,
  colorNeutralBackground1: "#ffffff",
  colorNeutralBackground1Hover: "#f4f8fa",
  colorNeutralBackground1Pressed: "#eef2f5",
  colorNeutralBackground1Selected: "#f4f8fa",
  colorNeutralBackground2: "#f4f8fa",
  colorNeutralBackground3: "#eef2f5",
  colorNeutralBackground4: "#dde4e9",
  colorSubtleBackgroundHover: "rgba(17, 107, 115, 0.07)",
  colorSubtleBackgroundPressed: "rgba(17, 107, 115, 0.12)",
  colorSubtleBackgroundSelected: "rgba(17, 107, 115, 0.12)",
  colorNeutralCardBackground: "#ffffff",
  colorNeutralCardBackgroundHover: "#fbfdfd",
  colorNeutralCardBackgroundPressed: "#f4f8fa",
  colorNeutralForeground1: "#152633",
  colorNeutralForeground1Hover: "#0d1c27",
  colorNeutralForeground1Pressed: "#0d1c27",
  colorNeutralForeground2: "#28414f",
  colorNeutralForeground2Hover: "#116b73",
  colorNeutralForeground2Pressed: "#0c5860",
  colorNeutralForeground2BrandHover: "#116b73",
  colorNeutralForeground2BrandPressed: "#0c5860",
  colorNeutralForeground2BrandSelected: "#116b73",
  colorNeutralForeground3: "#4d6675",
  colorNeutralForeground4: "#526a78",
  colorNeutralStroke1: "#b9c6cf",
  colorNeutralStroke1Hover: "rgba(17, 107, 115, 0.45)",
  colorNeutralStroke1Pressed: "#116b73",
  colorNeutralStroke2: "#d6dee4",
  colorNeutralStroke3: "#e4eaef",
  colorNeutralStrokeAccessible: "#4d6675",
  colorNeutralStrokeAccessibleHover: "#28414f",
  colorNeutralStrokeAccessiblePressed: "#116b73",
  colorStrokeFocus2: "#116b73",
  colorBrandBackground: "#116b73",
  colorBrandBackgroundHover: "#0c5860",
  colorBrandBackgroundPressed: "#0a4a51",
  colorBrandBackgroundSelected: "#0c5860",
  colorCompoundBrandBackground: "#116b73",
  colorCompoundBrandBackgroundHover: "#0c5860",
  colorCompoundBrandBackgroundPressed: "#0a4a51",
  colorCompoundBrandStroke: "#116b73",
  colorCompoundBrandStrokeHover: "#0c5860",
  colorCompoundBrandStrokePressed: "#0a4a51",
  colorNeutralForegroundOnBrand: "#ffffff",
  colorBrandForeground1: "#116b73",
  colorBrandForeground2: "#0c5860",
  colorBrandForegroundLink: "#116b73",
  colorBrandForegroundLinkHover: "#0c5860",
  colorBrandForegroundLinkPressed: "#0a4a51",
  colorBrandStroke1: "#116b73",
  colorBrandStroke2: "rgba(17, 107, 115, 0.45)",
  colorBrandBackground2: "rgba(17, 107, 115, 0.07)",
  colorStatusSuccessForeground1: "#1c7a51",
  colorStatusWarningForeground1: "#8a5310",
  colorStatusDangerForeground1: "#a3231b",
  shadow16: "0 12px 28px rgba(40, 60, 80, 0.1), 0 0 0 1px #d6dee4",
  shadow28: "0 12px 28px rgba(40, 60, 80, 0.14), 0 0 0 1px #d6dee4",
  shadow64: "0 10px 30px rgba(40, 60, 80, 0.16), 0 0 0 1px #d6dee4",
};

/** Page grounds, used by index.html, the manifest and the status bar. */
export const PAGE_NIGHT = "#0a161e";
export const PAGE_PAPER = "#eef2f5";
