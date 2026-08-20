import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import PptxGenJS from "pptxgenjs";
import { FILES_DIR } from "../config.js";

const THEMES = {
  claude: { bg: "1A1915", panel: "26251F", accent: "D97757", text: "F5F2EA", muted: "B8B2A3" },
  light: { bg: "FFFFFF", panel: "F4F1EA", accent: "C2410C", text: "1F2328", muted: "5A6069" },
  ocean: { bg: "0B2333", panel: "123449", accent: "38BDF8", text: "F0F9FF", muted: "9FC4DA" },
  forest: { bg: "10231A", panel: "173526", accent: "4ADE80", text: "ECFDF5", muted: "9CC9B4" },
};

function slug(text) {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "deck"
  );
}

/**
 * Renders a deck outline into a real .pptx on disk.
 * outline: { title, subtitle, theme, slides: [{ title, bullets[], notes }] }
 */
export async function buildDeck(outline) {
  const theme = THEMES[outline.theme] || THEMES.claude;
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.author = "Nova";
  pptx.title = outline.title;

  const title = pptx.addSlide();
  title.background = { color: theme.bg };
  title.addShape(pptx.ShapeType.rect, {
    x: 0, y: 0, w: 0.28, h: 5.63, fill: { color: theme.accent },
  });
  title.addText(outline.title, {
    x: 0.9, y: 1.8, w: 8.4, h: 1.4,
    fontSize: 40, bold: true, color: theme.text, fontFace: "Arial",
  });
  if (outline.subtitle) {
    title.addText(outline.subtitle, {
      x: 0.9, y: 3.15, w: 8.4, h: 0.8,
      fontSize: 18, color: theme.muted, fontFace: "Arial",
    });
  }

  for (const [index, slide] of (outline.slides || []).entries()) {
    const s = pptx.addSlide();
    s.background = { color: theme.bg };
    s.addText(slide.title || `Slide ${index + 2}`, {
      x: 0.7, y: 0.5, w: 8.6, h: 0.8,
      fontSize: 28, bold: true, color: theme.text, fontFace: "Arial",
    });
    s.addShape(pptx.ShapeType.rect, {
      x: 0.72, y: 1.32, w: 1.1, h: 0.06, fill: { color: theme.accent },
    });

    const bullets = (slide.bullets || []).filter(Boolean);
    if (bullets.length) {
      s.addText(
        bullets.map((b) => ({ text: b, options: { breakLine: true } })),
        {
          x: 0.7, y: 1.7, w: 8.6, h: 3.4,
          fontSize: bullets.length > 5 ? 15 : 18,
          color: theme.text, fontFace: "Arial",
          bullet: { characterCode: "2022" },
          lineSpacingMultiple: 1.35,
          valign: "top",
        },
      );
    }
    s.addText(String(index + 2), {
      x: 9.0, y: 5.0, w: 0.6, h: 0.3,
      fontSize: 10, color: theme.muted, align: "right", fontFace: "Arial",
    });
    if (slide.notes) s.addNotes(slide.notes);
  }

  const fileId = `${slug(outline.title)}-${crypto.randomBytes(4).toString("hex")}`;
  const fileName = `${slug(outline.title)}.pptx`;
  const filePath = path.join(FILES_DIR, `${fileId}.pptx`);
  const buffer = await pptx.write({ outputType: "nodebuffer" });
  fs.writeFileSync(filePath, buffer);

  return {
    fileId,
    fileName,
    filePath,
    slideCount: (outline.slides?.length || 0) + 1,
    downloadPath: `/files/${fileId}.pptx`,
  };
}

export function readFileById(fileId) {
  const filePath = path.join(FILES_DIR, `${fileId}.pptx`);
  if (!fs.existsSync(filePath)) return null;
  return {
    fileName: `${fileId.replace(/-[0-9a-f]{8}$/, "")}.pptx`,
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    data: fs.readFileSync(filePath),
  };
}
