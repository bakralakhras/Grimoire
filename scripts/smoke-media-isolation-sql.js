// Usage: node scripts/smoke-media-isolation-sql.js <temporary directory containing node_modules/@electric-sql/pglite>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(require.resolve('@electric-sql/pglite', { paths: [process.argv[2] || process.cwd()] }));

(async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema auth;
      create table auth.users(id uuid primary key);
      create role authenticated;
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      create schema storage;
      create table storage.buckets(id text primary key, name text, public boolean);
      create table storage.objects(id uuid primary key, bucket_id text, name text);
      create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1, '/') $$;
    `);
    const migration = name => fs.readFileSync(path.join(__dirname, '..', 'supabase', name), 'utf8');
    await db.exec(migration('sanctum_cross_device_v1.sql'));
    await db.exec(migration('sanctum_media_isolation_v2.sql'));
    await db.exec(migration('sanctum_media_isolation_v2.sql'));
    const user = '00000000-0000-4000-8000-000000000001';
    const other = '00000000-0000-4000-8000-000000000002';
    await db.exec(`insert into auth.users values ('${user}'), ('${other}');
      insert into sanctum_media(id, owner_id, kind, title) values
      ('epub', '${user}', 'book', 'Same title'), ('audio', '${user}', 'audiobook', 'Same title'),
      ('panels', '${user}', 'manhwa', 'Same title');
      insert into sanctum_library(user_id, media_id) values ('${user}','epub'), ('${user}','audio'), ('${other}','epub');
      insert into sanctum_units(id,media_id,kind,ordinal) values ('audio-chapter','audio','chapter',0);
    `);
    const rejects = async sql => assert.rejects(db.exec(sql));
    await rejects("update sanctum_media set kind='audiobook' where id='epub'");
    await rejects("update sanctum_units set media_id='epub' where id='audio-chapter'");
    await rejects("insert into sanctum_units(id,media_id,kind,ordinal) values ('wrong','panels','episode',0)");
    await rejects(`insert into sanctum_assets(user_id,media_id,role,object_path) values ('${user}','epub','audio','bad.mp3')`);
    await rejects(`insert into sanctum_assets(user_id,media_id,unit_id,role,object_path) values ('${user}','epub','audio-chapter','cover','bad.jpg')`);
    await rejects(`insert into sanctum_progress(user_id,media_id,unit_id,client_updated_at) values ('${user}','epub','audio-chapter',now())`);
    await rejects(`insert into sanctum_progress(user_id,media_id,location_cfi,client_updated_at) values ('${user}','audio','epubcfi(/6/2)',now())`);
    await db.exec(`set role authenticated; set request.jwt.claim.sub = '${user}';`);
    const art = async (slot, object, at) => db.query('select sanctum_upsert_artwork($1,$2,$3,$4)', ['epub',slot,object,at]);
    await art('cover', `${user}/epub/artwork/cover/one.jpg`, '2026-09-16T10:00:00Z');
    await art('shelf', `${user}/epub/artwork/shelf/two.jpg`, '2026-09-16T10:00:00Z');
    await art('shelf', null, '2026-09-16T12:00:00Z');
    await art('shelf', `${user}/epub/artwork/shelf/stale.jpg`, '2026-09-16T11:00:00Z');
    const rows = (await db.query('select slot, object_path from sanctum_artwork order by slot')).rows;
    assert.equal(rows.length, 2);
    assert.match(rows[0].object_path, /cover\/one.jpg$/);
    assert.equal(rows[1].object_path, null);
    await assert.rejects(art('list', `${user}/audio/artwork/list/wrong.jpg`, '2026-09-16T13:00:00Z'));
    await db.exec(`set request.jwt.claim.sub = '${other}';`);
    assert.equal((await db.query('select * from sanctum_artwork')).rows.length, 0);
    await art('cover', `${other}/epub/artwork/cover/own.jpg`, '2026-09-16T14:00:00Z');
    assert.equal((await db.query('select * from sanctum_artwork')).rows.length, 1);
    await db.exec('reset role');
    assert.equal((await db.query(migration('audit_media_isolation.sql'))).rows.length, 0);
    console.log('SQL isolation passed: repeatable migration, immutable types, units/assets/progress, independent artwork, stale resets, and user isolation.');
  } finally { await db.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
