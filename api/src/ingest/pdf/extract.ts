import { OPS, Util, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { joinRules, type PageGeometry, type Rule, type Word } from './geometry.js';

type Matrix = number[];
// pdf.js packs path data as [op, ...coords]. These are its internal op codes.
const [MOVE, LINE, CURVE, QUADRATIC, CLOSE] = [0, 1, 2, 3, 4];

const IMAGE_OPS = new Set([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintImageMaskXObject,
  OPS.paintImageXObjectRepeat,
  OPS.paintImageMaskXObjectGroup,
]);

/** Reads one page into words and ruled lines, turned the right way up. */
export async function extractPage(page: PDFPageProxy): Promise<PageGeometry> {
  const operators = await page.getOperatorList(); // first: it also loads the fonts we ask about below
  const { items } = await page.getTextContent();
  const texts = items.flatMap((i) => ('str' in i && i.str.trim() !== '' ? [i] : []));

  // Wide tables are often printed sideways on an upright page. Turn the page so most text is level.
  const base = page.getViewport({ scale: 1 }).transform as Matrix;
  const turns = [0, 0, 0, 0];
  for (const item of texts) turns[quarterTurns(Util.transform(base, item.transform))]! += item.str.length;
  const turn = turns.indexOf(Math.max(...turns));
  const viewport = page.getViewport({ scale: 1, rotation: (page.rotate + (4 - turn) * 90) % 360 });
  const toDisplay = viewport.transform as Matrix;

  const boldFonts = new Map<string, boolean>();
  const isBold = (font: string) => {
    if (!boldFonts.has(font)) {
      const name = page.commonObjs.has(font) ? String(page.commonObjs.get(font)?.name ?? '') : '';
      boldFonts.set(font, /bold|black|heavy|demi/i.test(name));
    }
    return boldFonts.get(font)!;
  };

  const words: Word[] = [];
  for (const item of texts) {
    const m: Matrix = Util.transform(toDisplay, item.transform);
    const size = Math.hypot(m[2]!, m[3]!) || item.height || 1;
    const angle = quarterTurns(m);
    const [x, y, w] = [m[4]!, m[5]!, item.width];
    const box =
      angle === 0
        ? { x0: x, x1: x + w, y0: y - size, y1: y }
        : angle === 1
          ? { x0: x, x1: x + size, y0: y, y1: y + w }
          : angle === 2
            ? { x0: x - w, x1: x, y0: y, y1: y + size }
            : { x0: x - size, x1: x, y0: y - w, y1: y };
    const outside = box.x1 < 0 || box.x0 > viewport.width || box.y1 < 0 || box.y0 > viewport.height;
    if (!outside) words.push({ text: item.str, ...box, size, bold: isBold(item.fontName) });
  }

  const { horizontal, vertical } = readRules(operators, toDisplay);
  return {
    width: viewport.width,
    height: viewport.height,
    words: dropOverprinted(words),
    horizontal: joinRules(horizontal).filter((r) => r.to - r.from > 8),
    vertical: joinRules(vertical).filter((r) => r.to - r.from > 5),
    hasImage: operators.fnArray.some((fn) => IMAGE_OPS.has(fn)),
  };
}

const quarterTurns = (m: Matrix) => (Math.round(Math.atan2(-m[1]!, m[0]!) / (-Math.PI / 2)) + 4) % 4;

/** Some PDFs fake bold by printing the same text twice, a fraction of a point apart. */
function dropOverprinted(words: Word[]) {
  const seen = new Set<string>();
  return words.filter((w) => {
    const key = `${w.text}|${Math.round(w.x0 / 2)}|${Math.round(w.y1 / 2)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function readRules(list: { fnArray: number[]; argsArray: any[] }, toDisplay: Matrix) {
  const horizontal: Rule[] = [];
  const vertical: Rule[] = [];
  let matrix: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];

  const addLine = ([ax, ay]: Point, [bx, by]: Point) => {
    const [dx, dy] = [Math.abs(ax - bx), Math.abs(ay - by)];
    if (dy < 1 && dx > 1) horizontal.push({ at: (ay + by) / 2, from: Math.min(ax, bx), to: Math.max(ax, bx) });
    else if (dx < 1 && dy > 1) vertical.push({ at: (ax + bx) / 2, from: Math.min(ay, by), to: Math.max(ay, by) });
  };

  list.fnArray.forEach((fn, i) => {
    const args = list.argsArray[i];
    if (fn === OPS.save) stack.push(matrix);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? matrix;
    else if (fn === OPS.transform) matrix = Util.transform(matrix, args);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(matrix);
      if (args?.[0]) matrix = Util.transform(matrix, args[0]);
    } else if (fn === OPS.constructPath) {
      const [paint, [data]] = args as [number, [ArrayLike<number> | null]];
      if (!data || paint === OPS.endPath) return; // a clipping path: nothing is drawn
      const m = Util.transform(toDisplay, matrix) as Matrix;
      const place = (x: number, y: number): Point => [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!];
      for (const shape of readShapes(data, place)) {
        const xs = shape.map((p) => p[0]);
        const ys = shape.map((p) => p[1]);
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        // Word and Excel draw borders as very thin filled boxes. Treat those as one line.
        if (y1 - y0 < 2.5 && x1 - x0 > 2.5) addLine([x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]);
        else if (x1 - x0 < 2.5 && y1 - y0 > 2.5) addLine([(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]);
        else for (let p = 1; p < shape.length; p++) addLine(shape[p - 1]!, shape[p]!);
      }
    }
  });
  return { horizontal, vertical };
}

type Point = [number, number];

function readShapes(data: ArrayLike<number>, place: (x: number, y: number) => Point) {
  const shapes: Point[][] = [];
  let shape: Point[] = [];
  let curved = false; // logos, rounded boxes, letters drawn as outlines
  const finish = () => {
    if (shape.length > 1 && !curved) shapes.push(shape);
    shape = [];
    curved = false;
  };
  for (let i = 0; i < data.length; ) {
    const op = data[i++];
    if (op === MOVE || op === LINE) {
      if (op === MOVE) finish();
      shape.push(place(data[i]!, data[i + 1]!));
      i += 2;
    } else if (op === CURVE || op === QUADRATIC) {
      curved = true;
      i += op === CURVE ? 6 : 4;
    } else if (op === CLOSE) {
      if (shape.length > 1) shape.push(shape[0]!);
    } else break; // unknown op: stop rather than read garbage
  }
  finish();
  return shapes;
}
