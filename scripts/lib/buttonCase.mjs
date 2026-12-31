import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { toTitleCase } from './labelCase.mjs';

const BUTTON = /^(?:\w*Button|button|\w*MenuItem|AlertDialogAction|AlertDialogCancel|ToastAction)$/;
const BUTTON_PROP = /^(?:actionLabel|confirmLabel|confirmText|cancelLabel|cancelText|submitLabel|submitText|buttonLabel|buttonText|ctaLabel|ctaText|cta|createLabel|addLabel|saveLabel)$/;
const HANDLER = /^(?:onClick|onSelect|onPress|onAction|onApply|onRun|href|to|run|prompt|destination|confirmTitle)$/;
const ENTITY = /&#?\w+;/g;
const HOLE = '\u0001';

export const buttonFiles = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name).replace(/\\/g, '/');
  if (statSync(path).isDirectory()) return buttonFiles(path);
  return /\.tsx?$/.test(name) && !/generated|\.d\.ts$/.test(path) ? [path] : [];
});

export function buttonCaseFixes(file, text) {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const fixes = new Map();


  let plain = false;
  const settle = (pieces) => {
    const shown = pieces.map((p) => (p ? p.text : HOLE)).join('');
    const label = shown.replace(/\s+/g, ' ').trim();
    if (!/[a-z]/.test(label) || /[.?!]$/.test(label) || label.split(' ').length > 9) return;
    if (plain && !/^[^A-Za-z\u0001]*[A-Z]/.test(label) || /\/\w+\//.test(label)) return;
    const cased = toTitleCase(shown.replace(ENTITY, (e) => '…'.repeat(e.length)));
    let at = 0;
    for (const p of pieces) {
      const length = p ? p.text.length : 1;
      const to = cased.slice(at, at + length).split('').map((c, i) => (c === '…' ? shown[at + i] : c)).join('');
      if (p && to !== p.text) fixes.set(p.start, { start: p.start, end: p.start + length, from: p.text, to });
      at += length;
    }
  };
  const inner = (node) => {
    const start = node.getStart(src) + 1;
    const raw = text.slice(start, node.getEnd() - 1);
    return raw.includes('\\') ? null : { start, text: raw };
  };

  const readings = (node) => {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return readings(node.expression);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [[inner(node)]];
    if (ts.isConditionalExpression(node)) return [...readings(node.whenTrue), ...readings(node.whenFalse)];
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return readings(node.right);
      if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) return [...readings(node.left), ...readings(node.right)];
    }
    if (ts.isTemplateExpression(node)) {
      const quasi = (n, head) => ({ start: n.getStart(src) + 1, text: text.slice(n.getStart(src) + 1, n.getEnd() - (head ? 2 : 1)) });
      const out = [quasi(node.head, true)];
      node.templateSpans.forEach((span, i) => out.push(null, quasi(span.literal, i < node.templateSpans.length - 1)));
      return [out];
    }
    if (ts.isCallExpression(node) && node.expression.getText(src) === 'countOf') {
      return node.arguments.slice(1).filter(ts.isStringLiteral).map((a) => [null, { start: -1, text: ' ' }, inner(a)]);
    }
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) { children(node.children, false); return [[null]]; }
    return [[null]];
  };

  const children = (kids, own) => {
    const line = [];
    for (const kid of kids) {
      if (ts.isJsxText(kid)) line.push({ start: kid.getFullStart(), text: kid.text });
      else if (ts.isJsxExpression(kid) && kid.expression) {
        const said = readings(kid.expression);
        const before = line.map((p) => (p ? p.text : HOLE)).join('');
        for (const pieces of said) if (!/\w$/.test(before)) settle([...(before.trim() ? [null, { start: -1, text: ' ' }] : []), ...pieces]);
        line.push(null);
      } else if (ts.isJsxElement(kid)) {
        const tag = kid.openingElement.tagName.getText(src);
        if (own && /^(?:span|strong|b|Link|a|NavLink)$/.test(tag)) children(kid.children, own);
        line.push({ start: -1, text: '  ' });
      } else if (ts.isJsxSelfClosingElement(kid)) line.push({ start: -1, text: ' ' });
    }
    settle(line);
  };

  const visit = (node) => {
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText(src);
      if (BUTTON.test(tag)) {
        plain = tag === 'button';
        children(node.children, !plain);
        plain = false;
      }
    }
    if (ts.isJsxAttribute(node) && BUTTON_PROP.test(node.name.getText(src)) && node.initializer) {
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      if (value) readings(value).forEach(settle);
    }
    if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent)) {
      const name = node.name.getText(src);
      const has = (test) => node.parent.properties.some((p) => p.name && test.test(p.name.getText(src)));
      const isAction = (name === 'label' || (name === 'action' && has(/^(?:label|title)$/))) && (has(HANDLER) || (has(/^options$/) && has(/^placeholder$/)));
      if (isAction || BUTTON_PROP.test(name)) readings(node.initializer).forEach(settle);
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  fixes.delete(-1);
  return [...fixes.values()];
}
