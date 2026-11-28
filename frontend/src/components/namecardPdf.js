import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';

const REFERENCE_PAGE_WIDTH = 420;
const NAMES_PER_PAGE = 4;

function drawParticipantName(page, person, index, adjustment, font) {
  const { width, height } = page.getSize();
  const lines = [person.first_name, person.last_name].filter(Boolean).map(String);
  if (!lines.length) return;

  const requestedSize = width * 0.034 * (adjustment.scale / 100);
  const maxLineWidth = Math.max(...lines.map(line => font.widthOfTextAtSize(line, requestedSize)));
  const maxWidth = width * 0.5 * 0.9;
  const fontSize = requestedSize * Math.min(1, maxWidth / maxLineWidth);
  const lineGap = fontSize * 0.12;
  const totalHeight = lines.length * fontSize + (lines.length - 1) * lineGap;
  const column = index % 2;
  const row = Math.floor(index / 2);
  const centerX = width * (column * 0.5 + 0.25);
  const centerY = height * (1 - (row * 0.5 + 0.25));
  const xOffset = (adjustment.x / REFERENCE_PAGE_WIDTH) * width;
  const yOffset = (adjustment.y / REFERENCE_PAGE_WIDTH) * width;
  const firstBaseline = centerY - yOffset + totalHeight / 2 - fontSize * 0.8;

  lines.forEach((line, lineIndex) => {
    const textWidth = font.widthOfTextAtSize(line, fontSize);
    page.drawText(line, {
      x: centerX + xOffset - textWidth / 2,
      y: firstBaseline - lineIndex * (fontSize + lineGap),
      size: fontSize,
      font,
      color: rgb(25 / 255, 50 / 255, 74 / 255),
    });
  });
}

export async function buildNamecardPdf({
  frontFile,
  backFile,
  fontFile,
  participants,
  adjustments,
}) {
  const fontExtension = fontFile?.name?.split('.').pop()?.toLowerCase();
  if (!['ttf', 'otf'].includes(fontExtension)) {
    throw new Error('A TTF or OTF font file is required');
  }

  const [frontTemplate, backTemplate] = await Promise.all([
    PDFDocument.load(await frontFile.arrayBuffer()),
    PDFDocument.load(await backFile.arrayBuffer()),
  ]);
  const frontPageSize = frontTemplate.getPage(0).getSize();
  const backPageSize = backTemplate.getPage(0).getSize();

  if (
    Math.abs(frontPageSize.width - backPageSize.width) > 1
    || Math.abs(frontPageSize.height - backPageSize.height) > 1
  ) {
    throw new Error('Front and back PDF templates must have matching page sizes');
  }

  const output = await PDFDocument.create();
  output.registerFontkit(fontkit);
  const font = await output.embedFont(await fontFile.arrayBuffer(), { subset: true });

  for (let start = 0; start < participants.length; start += NAMES_PER_PAGE) {
    const frontPage = (await output.copyPages(frontTemplate, [0]))[0];
    output.addPage(frontPage);

    participants.slice(start, start + NAMES_PER_PAGE).forEach((person, index) => {
      drawParticipantName(
        frontPage,
        person,
        index,
        adjustments[person.id] || { x: 0, y: 0, scale: 100 },
        font,
      );
    });

    const backPage = (await output.copyPages(backTemplate, [0]))[0];
    output.addPage(backPage);
  }

  return output.save();
}
