import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stripComments } from '../helpers/stripComments';
import { ordersSource } from '../helpers/ordersSource';

describe('order tabs', () => {
  it('every tab on the strip is in the list that decides which tab opens', () => {
    const src = stripComments(ordersSource((p) => readFileSync(p, 'utf8')));
    const list = src.slice(src.indexOf('const orderTabs = useMemo'), src.indexOf('const [activeTab, setActiveTab]'));
    const strip = src.slice(src.indexOf('<Tabs value={currentTab}'));
    const tabs = [...strip.slice(0, strip.indexOf('</TabsList>')).matchAll(/<TabsTrigger value="([^"]+)"/g)].map((m) => m[1]);
    expect(tabs.length).toBeGreaterThan(5);
    expect(tabs.filter((t) => !list.includes(`'${t}'`))).toEqual([]);
  });
});
