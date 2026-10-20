import { execFileSync } from 'node:child_process';

// Dedicated-emulator caller only. Resolve actual OS accessibility bounds on each
// action; do not use fixed coordinates or change permission state via shell.
export async function tapAndroidSettingsNode(
  run: (...args: string[]) => string,
  selector: { resourceId: string; text?: string },
) {
  const deadline = Date.now() + 30000;

  while (true) {
    run('shell', 'uiautomator', 'dump', '/data/local/tmp/speely-settings-ui.xml');
    const xml = run('shell', 'cat', '/data/local/tmp/speely-settings-ui.xml');

    const point = JSON.parse(
      execFileSync(
        'python3',
        [
          '-c',
          `
import json,re,sys,xml.etree.ElementTree as E
s=json.loads(sys.argv[1]); matches=[]
for n in E.fromstring(sys.stdin.read()).iter('node'):
 if n.get('resource-id')!=s['resourceId'] or n.get('enabled')!='true': continue
 if 'text' in s and n.get('text')!=s['text']: continue
 b=re.fullmatch(r'\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]',n.get('bounds',''))
 if not b: continue
 x1,y1,x2,y2=map(int,b.groups())
 if x2>x1 and y2>y1: matches.append([(x1+x2)//2,(y1+y2)//2])
if len(matches)>1: raise ValueError('Ambiguous OS settings selector')
print(json.dumps(matches[0] if matches else None))
`,
          JSON.stringify(selector),
        ],
        { input: xml, encoding: 'utf8' },
      ),
    ) as [number, number] | null;

    if (point) {
      run('shell', 'input', 'tap', String(point[0]), String(point[1]));
      return;
    }

    if (Date.now() > deadline)
      throw new Error(`OS settings node unavailable: ${selector.resourceId}`);
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}
