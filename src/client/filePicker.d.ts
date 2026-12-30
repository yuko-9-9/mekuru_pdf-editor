// ブラウザーのファイル選びと、ファイルへの上書き。使えないブラウザーもあり、TypeScript の型にはまだない
type FileTypes = { description: string; accept: Record<string, string[]> }[];
interface Window {
  showOpenFilePicker?(o: { types: FileTypes; excludeAcceptAllOption?: boolean }): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?(o: { suggestedName: string; types: FileTypes }): Promise<FileSystemFileHandle>;
}
interface FileSystemFileHandle {
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
}
interface DataTransferItem {
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
}
