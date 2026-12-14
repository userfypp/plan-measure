export const PROJECT_FILE_EXTENSION = ".planispan";
export const LEGACY_PROJECT_FILE_EXTENSION = ".planmeasure";
export const PROJECT_FILE_EXTENSIONS = [
  PROJECT_FILE_EXTENSION,
  LEGACY_PROJECT_FILE_EXTENSION,
] as const;

export function isProjectFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return PROJECT_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}
