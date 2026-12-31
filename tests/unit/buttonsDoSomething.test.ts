import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const BUTTON = /^(Button|button|DropdownMenuItem|IconButton)$/;
const WIRED = ['onClick', 'onSelect', 'onPointerDown', 'onMouseDown', 'asChild', 'form', 'disabled'];
const WRAPPER = /Trigger|Popover$|Close|Action|Cancel|^Link$|^label$|^a$|Dropzone|[fF]orm$/;

export const deadButtons = (file: string, src: string): number[] => {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && BUTTON.test(node.tagName.getText())) {
      const props = node.attributes.properties;
      const wired = props.some((a) => ts.isJsxSpreadAttribute(a)
        || WIRED.includes(a.name.getText())
        || (a.name.getText() === 'type' && /submit/.test(a.getText())));
      let handed = false;
      for (let p: ts.Node | undefined = node.parent; p && !handed; p = p.parent) {
        handed = ts.isJsxAttribute(p) || (ts.isJsxElement(p) && WRAPPER.test(p.openingElement.tagName.getText()));
      }
      if (!wired && !handed) lines.push(sf.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
};

describe('a button does something', () => {
  it('spots a button with nothing attached, and leaves a wired one alone', () => {
    expect(deadButtons('a.tsx', 'const A = () => <div><Button size="sm">Update</Button></div>;')).toEqual([1]);
    expect(deadButtons('a.tsx', 'const A = () => <Button onClick={go}>Update</Button>;')).toEqual([]);
    expect(deadButtons('a.tsx', 'const A = () => <SheetTrigger asChild><Button>Open</Button></SheetTrigger>;')).toEqual([]);
  });

  it('no screen has a button with nothing attached', () => {
    const files = execSync('git ls-files "src/*.tsx"').toString().split('\n')
      .filter((f) => f && !f.includes('components/core/ui/'));
    const dead = files.flatMap((f) => {
      const src = readFileSync(f, 'utf8');
      if (!/<(Button|button|DropdownMenuItem|IconButton)\b/.test(src)) return [];
      const lines = deadButtons(f, src);
      return lines.length ? [`${f}:${lines.join(',')}`] : [];
    });
    expect(dead, 'Give it an onClick, or remove it').toEqual([]);
  }, 60_000);
});
