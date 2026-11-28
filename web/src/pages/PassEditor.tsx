import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  Button,
  Caption1,
  Card,
  Checkbox,
  Dropdown,
  Field as FluentField,
  Input,
  MessageBar,
  MessageBarBody,
  MessageBarTitle,
  makeStyles,
  Option,
  Spinner,
  Subtitle2,
  Table,
  TableBody,
  TableCell,
  TableRow,
  Text,
  Title2,
  tokens,
} from "@fluentui/react-components";
import {
  AddRegular,
  ArrowLeftRegular,
  DeleteRegular,
  LinkRegular,
  SaveRegular,
  WalletCreditCardRegular,
} from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import {
  api,
  describeError,
  emptySpec,
  type Field,
  type FieldSection,
  type ImageSlot,
  type Mint,
  type PassRecord,
  type PassSpec,
  type PassStyle,
} from "../api";
import { ImageSlotPicker } from "../components/ImageSlotPicker";
import { MintDialog } from "../components/MintDialog";
import { PassPreview } from "../components/PassPreview";
import { navigate } from "../router";

const STYLES: { value: PassStyle; label: string; hint: string }[] = [
  { value: "generic", label: "Generic", hint: "Memberships, IDs, anything else" },
  { value: "storeCard", label: "Store card", hint: "Loyalty and gift cards" },
  { value: "eventTicket", label: "Event ticket", hint: "Concerts, shows, parties" },
  { value: "coupon", label: "Coupon", hint: "Offers and discounts" },
  { value: "boardingPass", label: "Boarding pass", hint: "Flights, trains, buses, boats" },
];

const SLOTS_BY_STYLE: Record<PassStyle, ImageSlot[]> = {
  generic: ["icon", "logo", "thumbnail"],
  storeCard: ["icon", "logo", "strip"],
  coupon: ["icon", "logo", "strip"],
  eventTicket: ["icon", "logo", "strip", "thumbnail", "background"],
  boardingPass: ["icon", "logo", "footer"],
};

const SECTIONS: { key: FieldSection; label: string; max: number; hint: string }[] = [
  {
    key: "headerFields",
    label: "Header",
    max: 3,
    hint: "Top right; visible when passes are stacked",
  },
  {
    key: "primaryFields",
    label: "Primary",
    max: 3,
    hint: "The big text. Boarding passes need two: from and to",
  },
  { key: "secondaryFields", label: "Secondary", max: 4, hint: "Below the primary fields" },
  { key: "auxiliaryFields", label: "Auxiliary", max: 5, hint: "Below the secondary fields" },
  {
    key: "backFields",
    label: "Back of pass",
    max: 20,
    hint: "Shown when the pass is flipped; links and phone numbers work",
  },
];

const BARCODES = [
  { value: "", label: "None" },
  { value: "qr", label: "QR code" },
  { value: "pdf417", label: "PDF417" },
  { value: "aztec", label: "Aztec" },
  { value: "code128", label: "Code 128 (not shown on Apple Watch)" },
] as const;

const useStyles = makeStyles({
  top: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalM,
    marginBottom: tokens.spacingVerticalL,
    flexWrap: "wrap",
  },
  title: { flexGrow: 1 },
  layout: {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) 360px",
    gap: tokens.spacingHorizontalXXL,
    alignItems: "start",
    "@media (max-width: 900px)": { gridTemplateColumns: "minmax(0, 1fr)" },
  },
  side: {
    position: "sticky",
    top: "72px",
    display: "grid",
    gap: tokens.spacingVerticalL,
    justifyItems: "center",
    "@media (max-width: 900px)": { position: "static", order: -1 },
  },
  form: { display: "grid", gap: tokens.spacingVerticalL },
  card: { display: "grid", gap: tokens.spacingVerticalM, padding: tokens.spacingHorizontalL },
  two: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: tokens.spacingHorizontalM,
    "@media (max-width: 600px)": { gridTemplateColumns: "1fr" },
  },
  three: {
    display: "grid",
    gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
    gap: tokens.spacingHorizontalM,
    "@media (max-width: 600px)": { gridTemplateColumns: "1fr" },
  },
  fieldRow: {
    display: "grid",
    gridTemplateColumns: "1fr 2fr auto",
    gap: tokens.spacingHorizontalS,
    alignItems: "end",
    "@media (max-width: 600px)": { gridTemplateColumns: "1fr auto" },
  },
  color: { display: "flex", alignItems: "center", gap: tokens.spacingHorizontalS },
  swatch: {
    width: "36px",
    height: "32px",
    padding: 0,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
    borderRadius: tokens.borderRadiusMedium,
    background: "none",
    cursor: "pointer",
  },
  actions: { display: "flex", gap: tokens.spacingHorizontalS, width: "100%", maxWidth: "340px" },
  grow: { flexGrow: 1 },
  mints: { width: "100%", maxWidth: "340px" },
});

function ColorInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value?: string;
  onChange: (v: string) => void;
}) {
  const styles = useStyles();
  return (
    <FluentField label={label}>
      <div className={styles.color}>
        <input
          className={styles.swatch}
          type="color"
          value={value ?? "#000000"}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label} picker`}
        />
        <Input
          value={value ?? ""}
          onChange={(_, d) => onChange(d.value)}
          root={{ style: { minWidth: 0, flexGrow: 1 } }}
          input={{ style: { minWidth: 0 } }}
        />
      </div>
    </FluentField>
  );
}

function toLocalInput(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalInput(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** Drops empty optional bits so the server's validation sees what the user meant. */
function cleanSpec(spec: PassSpec): PassSpec {
  const out: PassSpec = {
    ...spec,
    images: Object.fromEntries(
      Object.entries(spec.images).filter(
        ([s, v]) => v && SLOTS_BY_STYLE[spec.style].includes(s as ImageSlot),
      ),
    ),
  };
  for (const s of SECTIONS) {
    out[s.key] = (spec[s.key] ?? []).filter((f) => f.value.trim() || f.label?.trim());
  }
  if (!out.logoText) delete out.logoText;
  if (!out.barcode?.message) delete out.barcode;
  else if (!out.barcode.altText)
    out.barcode = { format: out.barcode.format, message: out.barcode.message };
  if (spec.style !== "boardingPass") delete out.transitType;
  if (!out.serialNumber) delete out.serialNumber;
  if (!out.locations?.length) delete out.locations;
  return out;
}

export function PassEditor({ passId }: { passId: string | null }) {
  const styles = useStyles();
  const [name, setName] = useState("");
  const [spec, setSpec] = useState<PassSpec>(emptySpec);
  const [mints, setMints] = useState<Mint[]>([]);
  const [loading, setLoading] = useState(!!passId);
  const [saving, setSaving] = useState<"save" | "mint" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [minted, setMinted] = useState<Mint | null>(null);
  // A new pass gets its id on first save; later saves update it instead of creating another.
  const [currentId, setCurrentId] = useState(passId);

  useEffect(() => {
    if (!passId) return;
    api<{ pass: PassRecord; mints: Mint[] }>(`/passes/${passId}`).then(
      ({ pass, mints }) => {
        setName(pass.name);
        setSpec({ ...emptySpec(), ...pass.spec });
        setMints(mints);
        setLoading(false);
      },
      (e) => {
        setError(describeError(e));
        setLoading(false);
      },
    );
  }, [passId]);

  const update = (patch: Partial<PassSpec>) => {
    setSpec((s) => ({ ...s, ...patch }));
    setSaved(false);
  };
  const updateField = (section: FieldSection, index: number, patch: Partial<Field>) =>
    update({
      [section]: (spec[section] ?? []).map((f, i) => (i === index ? { ...f, ...patch } : f)),
    });

  const save = async (): Promise<string> => {
    setError(null);
    const body = JSON.stringify({ name: name || spec.description, spec: cleanSpec(spec) });
    const { pass } = currentId
      ? await api<{ pass: PassRecord }>(`/passes/${currentId}`, { method: "PUT", body })
      : await api<{ pass: PassRecord }>("/passes", { method: "POST", body });
    setSaved(true);
    if (!currentId) {
      setCurrentId(pass.id);
      window.history.replaceState(null, "", `/passes/${pass.id}`);
    }
    return pass.id;
  };

  const onSave = async () => {
    setSaving("save");
    try {
      await save();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setSaving(null);
    }
  };

  const onMint = async () => {
    setSaving("mint");
    try {
      const id = await save();
      const { mint } = await api<{ mint: Mint }>(`/passes/${id}/mint`, { method: "POST" });
      setMints((m) => [mint, ...m]);
      setMinted(mint);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setSaving(null);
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

  const onDelete = async () => {
    if (
      !currentId ||
      !window.confirm("Delete this pass design? Passes already in someone's Wallet stay there.")
    )
      return;
    try {
      await api(`/passes/${currentId}`, { method: "DELETE" });
      navigate("/");
    } catch (e) {
      setError(describeError(e));
    }
  };

  if (loading) return <Spinner label="Loading pass" />;

  const slots = SLOTS_BY_STYLE[spec.style];

  return (
    <>
      <div className={styles.top}>
        <Button
          appearance="subtle"
          icon={<ArrowLeftRegular />}
          onClick={() => navigate("/")}
          aria-label="Back to passes"
        />
        <Title2 className={styles.title}>{currentId ? name || "Pass" : "New pass"}</Title2>
        {currentId && (
          <Button appearance="subtle" icon={<DeleteRegular />} onClick={onDelete}>
            Delete
          </Button>
        )}
      </div>
      <div className={styles.layout}>
        <div className={styles.form}>
          {error && (
            <MessageBar intent="error">
              <MessageBarBody>
                <MessageBarTitle>Can't save yet</MessageBarTitle>
                {error}
              </MessageBarBody>
            </MessageBar>
          )}
          <Card className={styles.card}>
            <Subtitle2>Basics</Subtitle2>
            <div className={styles.two}>
              <FluentField label="Design name" hint="Only you see this">
                <Input
                  value={name}
                  onChange={(_, d) => setName(d.value)}
                  placeholder="Alex's gym card"
                />
              </FluentField>
              <FluentField label="Style">
                <Dropdown
                  value={STYLES.find((s) => s.value === spec.style)?.label}
                  selectedOptions={[spec.style]}
                  onOptionSelect={(_, d) => update({ style: d.optionValue as PassStyle })}
                >
                  {STYLES.map((s) => (
                    <Option key={s.value} value={s.value} text={s.label}>
                      <div>
                        <Text>{s.label}</Text>
                        <br />
                        <Caption1>{s.hint}</Caption1>
                      </div>
                    </Option>
                  ))}
                </Dropdown>
              </FluentField>
              <FluentField label="Organization" required hint="Shown on the lock screen">
                <Input
                  value={spec.organizationName}
                  onChange={(_, d) => update({ organizationName: d.value })}
                />
              </FluentField>
              <FluentField label="Description" required hint="Read aloud by VoiceOver">
                <Input
                  value={spec.description}
                  onChange={(_, d) => update({ description: d.value })}
                  placeholder="Climbing gym membership"
                />
              </FluentField>
              <FluentField label="Logo text">
                <Input
                  value={spec.logoText ?? ""}
                  onChange={(_, d) => update({ logoText: d.value })}
                />
              </FluentField>
              {spec.style === "boardingPass" && (
                <FluentField label="Transit type" required>
                  <Dropdown
                    value={spec.transitType ?? ""}
                    selectedOptions={spec.transitType ? [spec.transitType] : []}
                    onOptionSelect={(_, d) =>
                      update({ transitType: d.optionValue as PassSpec["transitType"] })
                    }
                  >
                    {["air", "train", "bus", "boat", "generic"].map((t) => (
                      <Option key={t} value={t}>
                        {t}
                      </Option>
                    ))}
                  </Dropdown>
                </FluentField>
              )}
            </div>
          </Card>

          <Card className={styles.card}>
            <Subtitle2>Colors</Subtitle2>
            <div className={styles.three}>
              <ColorInput
                label="Background"
                value={spec.backgroundColor}
                onChange={(v) => update({ backgroundColor: v })}
              />
              <ColorInput
                label="Text"
                value={spec.foregroundColor}
                onChange={(v) => update({ foregroundColor: v })}
              />
              <ColorInput
                label="Labels"
                value={spec.labelColor}
                onChange={(v) => update({ labelColor: v })}
              />
            </div>
          </Card>

          <Card className={styles.card}>
            <Subtitle2>Images</Subtitle2>
            <Caption1>
              Upload one large image per slot; Passmint makes the @1x, @2x and @3x sizes. Drag and
              drop works too.
            </Caption1>
            {slots.map((slot) => (
              <ImageSlotPicker
                key={slot}
                slot={slot}
                value={spec.images[slot]}
                onChange={(id) => update({ images: { ...spec.images, [slot]: id } })}
                onError={setError}
              />
            ))}
          </Card>

          <Card className={styles.card}>
            <Subtitle2>Fields</Subtitle2>
            <Accordion multiple collapsible defaultOpenItems={["primaryFields", "secondaryFields"]}>
              {SECTIONS.map((section) => {
                const list = spec[section.key] ?? [];
                return (
                  <AccordionItem key={section.key} value={section.key}>
                    <AccordionHeader>
                      {section.label} ({list.length}/{section.max})
                    </AccordionHeader>
                    <AccordionPanel>
                      <div className={styles.form}>
                        <Caption1>{section.hint}</Caption1>
                        {list.map((f, i) => (
                          <div className={styles.fieldRow} key={`${section.key}-${i}`}>
                            <FluentField label={i === 0 ? "Label" : undefined}>
                              <Input
                                value={f.label ?? ""}
                                onChange={(_, d) => updateField(section.key, i, { label: d.value })}
                                aria-label={`${section.label} field ${i + 1} label`}
                              />
                            </FluentField>
                            <FluentField label={i === 0 ? "Value" : undefined}>
                              <Input
                                value={f.value}
                                onChange={(_, d) => updateField(section.key, i, { value: d.value })}
                                aria-label={`${section.label} field ${i + 1} value`}
                              />
                            </FluentField>
                            <Button
                              icon={<DeleteRegular />}
                              appearance="subtle"
                              aria-label="Remove field"
                              onClick={() =>
                                update({ [section.key]: list.filter((_, j) => j !== i) })
                              }
                            />
                          </div>
                        ))}
                        <div>
                          <Button
                            icon={<AddRegular />}
                            size="small"
                            disabled={list.length >= section.max}
                            onClick={() =>
                              update({ [section.key]: [...list, { label: "", value: "" }] })
                            }
                          >
                            Add field
                          </Button>
                        </div>
                      </div>
                    </AccordionPanel>
                  </AccordionItem>
                );
              })}
            </Accordion>
          </Card>

          <Card className={styles.card}>
            <Subtitle2>Barcode</Subtitle2>
            <div className={styles.three}>
              <FluentField label="Format">
                <Dropdown
                  value={BARCODES.find((b) => b.value === (spec.barcode?.format ?? ""))?.label}
                  selectedOptions={[spec.barcode?.format ?? ""]}
                  onOptionSelect={(_, d) =>
                    update({
                      barcode: d.optionValue
                        ? {
                            message: "",
                            ...spec.barcode,
                            format: d.optionValue as NonNullable<PassSpec["barcode"]>["format"],
                          }
                        : undefined,
                    })
                  }
                >
                  {BARCODES.map((b) => (
                    <Option key={b.value} value={b.value}>
                      {b.label}
                    </Option>
                  ))}
                </Dropdown>
              </FluentField>
              {spec.barcode && (
                <>
                  <FluentField label="Encoded value" required>
                    <Input
                      value={spec.barcode.message}
                      onChange={(_, d) =>
                        update({ barcode: { ...spec.barcode!, message: d.value } })
                      }
                    />
                  </FluentField>
                  <FluentField label="Text under code">
                    <Input
                      value={spec.barcode.altText ?? ""}
                      onChange={(_, d) =>
                        update({ barcode: { ...spec.barcode!, altText: d.value } })
                      }
                    />
                  </FluentField>
                </>
              )}
            </div>
          </Card>

          <Card className={styles.card}>
            <Subtitle2>When and where</Subtitle2>
            <Caption1>
              Wallet suggests the pass on the lock screen near these places or around this time.
            </Caption1>
            <div className={styles.two}>
              <FluentField label="Relevant date">
                <Input
                  type="datetime-local"
                  value={toLocalInput(spec.relevantDate)}
                  onChange={(_, d) => update({ relevantDate: fromLocalInput(d.value) })}
                />
              </FluentField>
              <FluentField label="Expires">
                <Input
                  type="datetime-local"
                  value={toLocalInput(spec.expirationDate)}
                  onChange={(_, d) => update({ expirationDate: fromLocalInput(d.value) })}
                />
              </FluentField>
            </div>
            {(spec.locations ?? []).map((loc, i) => (
              <div className={styles.three} key={`loc-${i}`}>
                <FluentField label="Latitude">
                  <Input
                    type="number"
                    value={String(loc.latitude)}
                    onChange={(_, d) =>
                      update({
                        locations: spec.locations?.map((l, j) =>
                          j === i ? { ...l, latitude: Number(d.value) } : l,
                        ),
                      })
                    }
                  />
                </FluentField>
                <FluentField label="Longitude">
                  <Input
                    type="number"
                    value={String(loc.longitude)}
                    onChange={(_, d) =>
                      update({
                        locations: spec.locations?.map((l, j) =>
                          j === i ? { ...l, longitude: Number(d.value) } : l,
                        ),
                      })
                    }
                  />
                </FluentField>
                <FluentField label="Lock-screen text">
                  <Input
                    value={loc.relevantText ?? ""}
                    onChange={(_, d) =>
                      update({
                        locations: spec.locations?.map((l, j) =>
                          j === i ? { ...l, relevantText: d.value || undefined } : l,
                        ),
                      })
                    }
                    contentAfter={
                      <Button
                        size="small"
                        appearance="transparent"
                        icon={<DeleteRegular />}
                        aria-label="Remove location"
                        onClick={() =>
                          update({ locations: spec.locations?.filter((_, j) => j !== i) })
                        }
                      />
                    }
                  />
                </FluentField>
              </div>
            ))}
            <div>
              <Button
                icon={<AddRegular />}
                size="small"
                disabled={(spec.locations?.length ?? 0) >= 10}
                onClick={() =>
                  update({
                    locations: [
                      ...(spec.locations ?? []),
                      { latitude: 37.3349, longitude: -122.009 },
                    ],
                  })
                }
              >
                Add location
              </Button>
            </div>
            <Checkbox
              checked={!!spec.sharingProhibited}
              onChange={(_, d) => update({ sharingProhibited: !!d.checked })}
              label="Hide the share button in Wallet"
            />
          </Card>
        </div>

        <aside className={styles.side}>
          <PassPreview spec={spec} />
          <div className={styles.actions}>
            <Button
              className={styles.grow}
              icon={saving === "save" ? <Spinner size="tiny" /> : <SaveRegular />}
              onClick={onSave}
              disabled={!!saving}
            >
              {saved ? "Saved" : "Save"}
            </Button>
            <Button
              className={styles.grow}
              appearance="primary"
              icon={saving === "mint" ? <Spinner size="tiny" /> : <WalletCreditCardRegular />}
              onClick={onMint}
              disabled={!!saving}
            >
              Mint pass
            </Button>
          </div>
          {mints.length > 0 && (
            <Card className={styles.mints}>
              <Subtitle2>Signed copies</Subtitle2>
              <Table size="small" aria-label="Signed copies">
                <TableBody>
                  {mints.map((m) => (
                    <TableRow key={m.id}>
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
        </aside>
      </div>
      <MintDialog mint={minted} onClose={() => setMinted(null)} />
    </>
  );
}
