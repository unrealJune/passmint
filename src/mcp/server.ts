import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { passSpecSchema } from "../passes/spec.js";
import { type Services, UserError } from "../services.js";

const INSTRUCTIONS = `Passmint signs Apple Wallet passes (.pkpass) with this server's Apple Pass Type ID.

Two ways to make a pass:
1. Simple: upload images with upload_file (icon is required; logo/strip/thumbnail/background/footer depend on style),
   describe the pass with save_pass, then mint_pass. The server resizes images to @1x/@2x/@3x and writes pass.json.
2. Prepared: write your own pass.json (any fields Apple supports) and call stamp_pass, either with a zip of the
   whole .pass folder uploaded via upload_file(kind=bundle), or with pass_json plus image assets mapped to
   bundle file names (icon.png, icon@2x.png, logo@3x.png, ...). passTypeIdentifier and teamIdentifier are always
   replaced with Passmint's; webServiceURL and authenticationToken are removed.

Uploading: upload_file returns a curl command with a single-use link that is valid for a few minutes; run it in a
shell. If you have no shell, pass data_base64 instead (small files only).

mint_pass and stamp_pass return a download_url. Opening it in Safari on an iPhone offers "Add to Apple Wallet";
opening it signs in to Passmint first, and only the account that minted the pass can download it, so
mint passes from the account of the person who will add them. Links last about a week; list_passes
or mint again for a fresh one. With a bearer token you can also GET the download_url directly.`;

function ok(value: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return ok(await fn());
  } catch (error) {
    if (error instanceof UserError) {
      const details = error.details ? `\n${JSON.stringify(error.details, null, 2)}` : "";
      return { isError: true, content: [{ type: "text", text: `${error.message}${details}` }] };
    }
    throw error;
  }
}

const MAX_INLINE_BYTES = 4 * 1024 * 1024;

export function createMcpServer(services: Services, userId: string): McpServer {
  const server = new McpServer(
    { name: "passmint", version: "0.1.0", title: "Passmint" },
    { instructions: INSTRUCTIONS },
  );

  server.registerTool(
    "upload_file",
    {
      title: "Upload an image or pass bundle",
      description:
        "Upload an image (PNG/JPEG/WebP/HEIC/SVG) for a pass, or a zip of a .pass folder to stamp. Without data_base64 this returns a single-use curl command to run in a shell; the asset_id is usable once the upload finishes. With data_base64 the file is stored immediately.",
      inputSchema: {
        kind: z
          .enum(["image", "bundle"])
          .describe("image for pass art, bundle for a zipped .pass folder"),
        filename: z
          .string()
          .min(1)
          .max(200)
          .describe("Local file name, e.g. logo.png (used in the curl command)"),
        data_base64: z
          .string()
          .max(Math.ceil((MAX_INLINE_BYTES * 4) / 3) + 4)
          .optional()
          .describe("The file's bytes, base64. Only for small files when you cannot run curl."),
      },
    },
    ({ kind, filename, data_base64 }) =>
      run(async () => {
        if (data_base64 !== undefined) {
          const asset = await services.storeAsset(
            userId,
            kind,
            filename,
            Buffer.from(data_base64, "base64"),
          );
          return { asset };
        }
        const upload = await services.createUpload(userId, kind, filename);
        return {
          ...upload,
          next: `Run the command from the directory containing ${filename}. It prints the stored asset as JSON. Then use asset_id ${upload.asset_id}.`,
        };
      }),
  );

  server.registerTool(
    "list_assets",
    {
      title: "List uploaded files",
      description: "List your uploaded images and bundles (newest first) with their ids and sizes.",
      inputSchema: { kind: z.enum(["image", "bundle"]).optional() },
      annotations: { readOnlyHint: true },
    },
    ({ kind }) => run(async () => ({ assets: await services.listAssets(userId, kind) })),
  );

  server.registerTool(
    "save_pass",
    {
      title: "Create or update a pass design",
      description:
        "Save a pass described field by field. Omit pass_id to create a new one; give it to replace that pass's design. Validates the spec and the image asset ids. Call mint_pass afterwards to sign it.",
      inputSchema: {
        pass_id: z.string().optional().describe("Existing pass to replace; omit to create"),
        name: z
          .string()
          .max(120)
          .optional()
          .describe("Your label for this design, e.g. 'Alex gym card'"),
        spec: passSpecSchema,
      },
    },
    ({ pass_id, name, spec }) =>
      run(async () => ({
        pass: await services.savePass(userId, { id: pass_id, name: name ?? "", spec }),
      })),
  );

  server.registerTool(
    "list_passes",
    {
      title: "List pass designs",
      description:
        "Without pass_id: your saved pass designs. With pass_id: that design's full spec and every signed copy (mint) with a fresh download link.",
      inputSchema: { pass_id: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    ({ pass_id }) =>
      run(async () => {
        if (!pass_id) {
          const passes = await services.listPasses(userId);
          return {
            passes: passes.map((p) => ({
              id: p.id,
              name: p.name,
              style: p.spec.style,
              mint_count: p.mint_count,
              updated_at: p.updated_at,
            })),
            stamped: (await services.listMints(userId)).filter((m) => m.source === "stamp"),
          };
        }
        const pass = await services.getPass(userId, pass_id);
        const mints = (await services.listMints(userId, pass_id)).map((m) => ({
          ...m,
          ...services.downloadLink(userId, m.id),
        }));
        return { pass, mints };
      }),
  );

  server.registerTool(
    "mint_pass",
    {
      title: "Sign a pass",
      description:
        "Sign a saved pass design into a .pkpass. Returns a download_url that adds the pass to Apple Wallet when opened on an iPhone. Each mint gets a new serial number unless the spec fixes one.",
      inputSchema: { pass_id: z.string() },
    },
    ({ pass_id }) => run(() => services.mintPass(userId, pass_id)),
  );

  server.registerTool(
    "stamp_pass",
    {
      title: "Sign a prepared pass.json or bundle",
      description:
        'Sign a pass you assembled yourself. Give bundle_asset_id (a zip uploaded with upload_file kind=bundle), or pass_json plus files mapping bundle file names to image asset ids, e.g. {"icon.png": "ast_…", "strip@2x.png": "ast_…"}. Images are used as given, not resized.',
      inputSchema: {
        bundle_asset_id: z.string().optional(),
        pass_json: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Complete pass.json object"),
        files: z
          .record(z.string(), z.string())
          .optional()
          .describe("Bundle file name to image asset id; icon.png (or @2x/@3x) is required"),
      },
    },
    ({ bundle_asset_id, pass_json, files }) =>
      run(async () => {
        if (bundle_asset_id) return services.stamp(userId, { bundleAssetId: bundle_asset_id });
        if (pass_json) return services.stamp(userId, { passJson: pass_json, files: files ?? {} });
        throw new UserError("give bundle_asset_id, or pass_json with files");
      }),
  );

  server.registerTool(
    "delete",
    {
      title: "Delete an asset, pass or mint",
      description:
        "Delete one of your uploaded assets (ast_…), pass designs (pass_…) or signed passes (mint_…). Passes already in someone's Wallet are not affected.",
      inputSchema: { id: z.string() },
      annotations: { destructiveHint: true },
    },
    ({ id }) =>
      run(async () => {
        const deleted = id.startsWith("ast_")
          ? await services.deleteAsset(userId, id)
          : id.startsWith("pass_")
            ? await services.deletePass(userId, id)
            : id.startsWith("mint_")
              ? await services.deleteMint(userId, id)
              : false;
        if (!deleted) throw new UserError(`${id} not found`, 404);
        return { deleted: id };
      }),
  );

  return server;
}
