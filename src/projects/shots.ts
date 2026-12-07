// Project screenshots go through Vite, so they ship under /assets/ with a content hash and cache for a year.

const SHOTS = import.meta.glob<string>('../assets/projects/*.webp', { eager: true, query: '?url', import: 'default' });

/** The built URL of src/assets/projects/<name>.webp. */
export function shotUrl(name: string): string {
  const url = SHOTS[`../assets/projects/${name}.webp`];
  if (!url) throw new Error(`no screenshot named ${name}`);
  return url;
}
