export class SessionExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionExportError';
  }
}
