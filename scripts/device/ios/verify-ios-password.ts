import { readFile, writeFile } from 'node:fs/promises';
import { createHash, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { suiteReportPaths } from './ios-suite-report';

const { sourceReport, output } = suiteReportPaths(process.argv);

const evidence: Record<string, unknown> = { createdAt: new Date().toISOString(), sourceReport };

const scrypt = promisify(scryptCallback);

try {
  const report = JSON.parse(await readFile(sourceReport, 'utf8'));
  Object.assign(evidence, { resultPath: report.resultPath, dbPath: report.dbPath });

  type Node = { nodeIdentifier?: string; result?: string; children?: Node[] };
  const flatten = (nodes: Node[]): Node[] =>
    nodes.flatMap(node => [node, ...flatten(node.children ?? [])]);

  assert.equal(
    report.sourceSha256,
    createHash('sha256')
      .update(await readFile('ios/App/SpeelyUITests/SpeelyUITests.swift'))
      .digest('hex'),
  );
  assert.equal(
    flatten(report.testNodes).find(n => n.nodeIdentifier === 'SpeelyUITests/testPasswordChange()')
      ?.result,
    'Passed',
  );
  const db = new DatabaseSync(report.dbPath, { readOnly: true });

  try {
    const users = db
      .prepare('SELECT id,password FROM users WHERE name=?')
      .all('iOS Password Tester');
    assert.equal(users.length, 1);

    const [salt, key] = String(users[0].password).split(':');
    assert(
      timingSafeEqual(
        (await scrypt('native-password-456!', salt, 64)) as Buffer,
        Buffer.from(key, 'hex'),
      ),
    );
    assert(
      !timingSafeEqual(
        (await scrypt('test-password-123!', salt, 64)) as Buffer,
        Buffer.from(key, 'hex'),
      ),
    );

    const sessions = db.prepare('SELECT user_id FROM sessions').all();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].user_id, users[0].id);

    const categories = db.prepare('SELECT name,group_id FROM group_categories').all();
    assert.equal(categories.length, 1);
    assert.equal(categories[0].name, 'PASSWORD SESSION');

    assert(
      db
        .prepare('SELECT 1 FROM members WHERE user_id=? AND group_id=?')
        .get(String(users[0].id), String(categories[0].group_id)),
    );

    await writeFile(
      output,
      JSON.stringify(
        {
          ...evidence,
          passed: true,
          verified: [
            'current XCTest passed',
            'stored hash accepts new synthetic credential and rejects old',
            'one fresh authenticated session',
            'category write after native session rotation persisted in own group',
          ],
        },
        null,
        2,
      ) + '\n',
    );
  } finally {
    db.close();
  }

  console.log('iOS password persistence verification passed.');
} catch (error) {
  await writeFile(
    output,
    JSON.stringify({ ...evidence, passed: false, error: String(error) }, null, 2) + '\n',
  );
  throw error;
}
