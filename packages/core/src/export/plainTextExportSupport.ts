const PLAIN_TEXT_HOST_SUFFIXES = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.dot',
  '.dotx',
  '.odt',
  '.ott',
  '.rtf',
  '.ppt',
  '.pptx',
  '.odp',
  '.xls',
  '.xlsx',
  '.ods',
  '.csv',
  '.txt',
  '.md',
  '.html',
  '.htm',
  '.xml',
  '.json',
  '.log',
]);

function hostFileExtension(hostFilePath: string): string {
  const base = hostFilePath.replace(/\\/g, '/').split('/').pop() ?? hostFilePath;
  const dot = base.lastIndexOf('.');
  return dot === -1 ? '' : base.slice(dot).toLowerCase();
}

export function isPlainTextExportSupported(hostFilePath: string): boolean {
  return PLAIN_TEXT_HOST_SUFFIXES.has(hostFileExtension(hostFilePath));
}
