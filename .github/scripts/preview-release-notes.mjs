import { appendFile } from "node:fs/promises";
import { releaseMetadata, collectSources } from "./publish-release.mjs";
import { githubApi } from "./github-api.mjs";
import { renderNotes } from "./format-release-notes.mjs";
import { readReleaseFiles } from "./release-files.mjs";

// CI runs offline by default. Local authenticated previews may opt in to PR links
// and closing references; this entry point performs no GitHub writes.
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--with-pull-requests"))
  throw new Error("Only --with-pull-requests is supported.");
const files = await readReleaseFiles();
const repository = process.env.GITHUB_REPOSITORY ?? "planispan/planispan";
const { entries } = releaseMetadata(files, {
  title: `chore(main): release ${files.manifest["."]}`,
});
const sources = args.includes("--with-pull-requests")
  ? await collectSources(githubApi(), repository, entries)
  : new Map();
const notes = renderNotes(entries, sources, repository);
console.log(notes);
if (process.env.GITHUB_STEP_SUMMARY)
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `# Release notes preview\n\n${notes}`);
