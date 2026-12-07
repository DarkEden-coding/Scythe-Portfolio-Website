// Tells IndexNow search engines (Bing, Yandex, Seznam, Naver and others) that every page in the
// sitemap may have changed, so they recrawl soon instead of on their own schedule. Runs after each
// deploy. The key is public by design: IndexNow checks it against public/<key>.txt on the site.
//
//   npm run indexnow

import { readFileSync } from 'node:fs';

const HOST = 'elliotscully.dev';
const KEY = '3c91361ad7f19e75fa4a0862d507a9c8';

const sitemap = readFileSync(new URL('../public/sitemap.xml', import.meta.url), 'utf8');
const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => url);

const res = await fetch('https://api.indexnow.org/indexnow', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList }),
});
// 200 and 202 both mean accepted; anything else is logged but doesn't fail the deploy.
console.log(`IndexNow: ${res.status} for ${urlList.length} URLs`);
if (!res.ok) console.log(await res.text());
