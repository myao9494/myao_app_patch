/**
 * ファイル一覧のテーブル（フォルダを先に、続けてファイルを表示）
 * - 行: 選択・カーソル（focused）・ドラッグ先ハイライト。data-path / data-index は範囲選択や
 *   キーボード操作のスクロールで使うため変更しないこと
 * - チェックボックスで Enter: 選択済みなら開く、未選択なら選択
 * - フォルダ名クリックで移動、ファイル行ダブルクリックで開く
 * - 見出しクリックで並べ替え、見出しの右クリックはペインのメニュー
 * - Git 列: G キーで確認した結果（getGitStatusLabel / getGitStatusTitle）
 * - iCloud Drive 上の未ダウンロードのファイルは名前の後ろに雲の印を出す
 * - 件数の多いフォルダでもカーソル移動が遅くならないよう、行は memo にして、変わった行だけを描き直す
 */
import { memo, useLayoutEffect, useRef, type DragEvent, type MouseEvent, type RefObject } from "react";
import { ChevronDown, ChevronUp, CloudDownload, Copy, Link } from "lucide-react";
import type { FileItem } from "../../types/file";
import { formatFileDate } from "../../utils/formatFileDate";
import { formatFileSize } from "../../utils/formatFileSize";
import type { FileListSortKey, FileListSortOrder } from "../../utils/fileListFilter";
import { getGitStatusLabel, getGitStatusTitle, type FolderGitStatus } from "../../utils/gitStatusDisplay";
import { FileIcon } from "../FileIcon";

interface FileListTableProps {
  folders: FileItem[];
  files: FileItem[];
  selectedItems: Set<string>;
  focusedIndex: number;
  dragOverPath: string | null;
  sortKey: FileListSortKey;
  sortOrder: FileListSortOrder;
  folderLatestModified: Record<string, string>;
  folderLatestModifiedLoading: Set<string>;
  gitStatuses: Record<string, FolderGitStatus>;
  isGitStatusLoading: boolean;
  onSort: (key: FileListSortKey) => void;
  onHeaderContextMenu: (e: MouseEvent<HTMLElement>) => void;
  onRowClick: (e: MouseEvent, item: FileItem, index: number) => void;
  onRowContextMenu: (e: MouseEvent, item: FileItem) => void;
  onToggleSelect: (path: string) => void;
  onOpenFolder: (path: string) => void;
  onOpenFile: (item: FileItem) => void;
  onCopyFullPath: (item: FileItem) => void;
  onCopyLink: (path: string, type: "file" | "directory") => void;
  onGitStatusAction: (item: FileItem) => void;
  onDragStart: (e: DragEvent, item: FileItem) => void;
  onDragOver: (e: DragEvent, path: string) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent, path: string) => void;
}

/** 行から呼ぶ操作。関数は描画のたびに作り直されるので、行には ref を渡して最新のものを呼ぶ */
type RowActions = Pick<
  FileListTableProps,
  | "onRowClick" | "onRowContextMenu" | "onToggleSelect" | "onOpenFolder" | "onOpenFile" | "onCopyFullPath" | "onCopyLink"
  | "onGitStatusAction" | "onDragStart" | "onDragOver" | "onDragLeave" | "onDrop"
>;

interface RowProps {
  item: FileItem;
  index: number;
  isSelected: boolean;
  isFocused: boolean;
  actions: RefObject<RowActions>;
}

function CheckboxCell({ item, isSelected, actions }: Pick<RowProps, "item" | "isSelected" | "actions">) {
  return (
    <td className="checkbox-col" onClick={(e) => e.stopPropagation()}>
      <input
        type="checkbox"
        checked={isSelected}
        onChange={() => actions.current.onToggleSelect(item.path)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (!isSelected) {
            actions.current.onToggleSelect(item.path);
          } else if (item.type === "directory") {
            actions.current.onOpenFolder(item.path);
          } else {
            actions.current.onOpenFile(item);
          }
        }}
      />
    </td>
  );
}

function CopyButtons({ item, actions }: Pick<RowProps, "item" | "actions">) {
  return (
    <>
      <button
        className="row-copy-btn"
        onClick={(e) => {
          e.stopPropagation();
          actions.current.onCopyFullPath(item);
        }}
        title="フルパスをコピー"
      >
        <Copy size={12} />
      </button>
      <button
        className="row-copy-btn"
        onClick={(e) => {
          e.stopPropagation();
          actions.current.onCopyLink(item.path, item.type);
        }}
        title="リンクをコピー"
      >
        <Link size={12} />
      </button>
    </>
  );
}

function GitStatusLabel({ item, status, actions }: Pick<RowProps, "item" | "actions"> & { status?: FolderGitStatus }) {
  if (!status) return null;
  const label = getGitStatusLabel(status);
  if (label === "-") {
    return <span title="Gitリポジトリ外、または変更・リモートとの差分なし">-</span>;
  }
  return (
    <button
      className="git-status-button"
      type="button"
      title={getGitStatusTitle(status)}
      onClick={(e) => {
        e.stopPropagation();
        actions.current.onGitStatusAction(item);
      }}
    >
      {label}
    </button>
  );
}

interface FolderRowProps extends RowProps {
  isDragOver: boolean;
  /** d キーで調べた、フォルダ配下の最新更新日時（調べていなければ undefined） */
  latestModified?: string;
  isLatestModifiedLoading: boolean;
  gitStatus?: FolderGitStatus;
}

const FolderRow = memo(function FolderRow({
  item,
  index,
  isSelected,
  isFocused,
  isDragOver,
  latestModified,
  isLatestModifiedLoading,
  gitStatus,
  actions,
}: FolderRowProps) {
  return (
    <tr
      data-path={item.path}
      data-index={index}
      className={`${isSelected ? "selected" : ""} ${isDragOver ? "drag-over" : ""} ${isFocused ? "focused" : ""}`}
      draggable
      onDragStart={(e) => actions.current.onDragStart(e, item)}
      onDragOver={(e) => actions.current.onDragOver(e, item.path)}
      onDragLeave={() => actions.current.onDragLeave()}
      onDrop={(e) => actions.current.onDrop(e, item.path)}
      onContextMenu={(e) => actions.current.onRowContextMenu(e, item)}
      onClick={(e) => actions.current.onRowClick(e, item, index)}
    >
      <CheckboxCell item={item} isSelected={isSelected} actions={actions} />
      <td className="name-cell">
        <div className="name-cell-content">
          <CopyButtons item={item} actions={actions} />
          <div className="name-info-wrapper" onClick={() => actions.current.onOpenFolder(item.path)}>
            <FileIcon name={item.name} type="directory" className="icon" />
            <span>{item.name}</span>
          </div>
        </div>
      </td>
      <td className="size-col">
        <div className="cell-content">-</div>
      </td>
      <td className="date-col">
        <div className="cell-content">
          {isLatestModifiedLoading ? "…" : formatFileDate(latestModified ?? item.modified)}
        </div>
      </td>
      <td className="git-col">
        <GitStatusLabel item={item} status={gitStatus} actions={actions} />
      </td>
    </tr>
  );
});

const FileRow = memo(function FileRow({ item, index, isSelected, isFocused, actions }: RowProps) {
  return (
    <tr
      data-path={item.path}
      data-index={index}
      className={`${isSelected ? "selected" : ""} ${isFocused ? "focused" : ""}`}
      draggable
      onDragStart={(e) => actions.current.onDragStart(e, item)}
      onContextMenu={(e) => actions.current.onRowContextMenu(e, item)}
      onClick={(e) => actions.current.onRowClick(e, item, index)}
      onDoubleClick={() => actions.current.onOpenFile(item)}
    >
      <CheckboxCell item={item} isSelected={isSelected} actions={actions} />
      <td className="name-cell">
        <div className="name-cell-content">
          <CopyButtons item={item} actions={actions} />
          <div className="name-info-wrapper">
            <FileIcon name={item.name} type="file" className="icon" />
            <span>{item.name}</span>
            {item.cloud_status === "not_downloaded" && (
              <span className="cloud-status-icon" title="iCloud から未ダウンロード（開くとダウンロードを始めます）">
                <CloudDownload size={12} aria-hidden="true" />
              </span>
            )}
          </div>
        </div>
      </td>
      <td className="size-col">
        <div className="cell-content">{formatFileSize(item.size)}</div>
      </td>
      <td className="date-col">
        <div className="cell-content">{formatFileDate(item.modified)}</div>
      </td>
      <td className="git-col" />
    </tr>
  );
});

export function FileListTable({
  folders,
  files,
  selectedItems,
  focusedIndex,
  dragOverPath,
  sortKey,
  sortOrder,
  folderLatestModified,
  folderLatestModifiedLoading,
  gitStatuses,
  isGitStatusLoading,
  onSort,
  onHeaderContextMenu,
  onRowClick,
  onRowContextMenu,
  onToggleSelect,
  onOpenFolder,
  onOpenFile,
  onCopyFullPath,
  onCopyLink,
  onGitStatusAction,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
}: FileListTableProps) {
  const sortIcon = (col: FileListSortKey) => {
    if (sortKey !== col) return null;
    return sortOrder === "asc" ? <ChevronUp size={12} /> : <ChevronDown size={12} />;
  };

  const rowActions: RowActions = {
    onRowClick, onRowContextMenu, onToggleSelect, onOpenFolder, onOpenFile, onCopyFullPath, onCopyLink,
    onGitStatusAction, onDragStart, onDragOver, onDragLeave, onDrop,
  };
  const actions = useRef(rowActions);
  useLayoutEffect(() => {
    actions.current = rowActions;
  });

  return (
    <div className="table-container">
      <table className="file-table">
        <thead onContextMenu={onHeaderContextMenu}>
          <tr>
            <th className="checkbox-col"></th>
            <th className="name-col" onClick={() => onSort("name")}>
              Name {sortIcon("name")}
            </th>
            <th className="size-col" onClick={() => onSort("size")}>
              Size {sortIcon("size")}
            </th>
            <th className="date-col" onClick={() => onSort("date")}>
              Date {sortIcon("date")}
            </th>
            <th className="git-col" title="Gキーでペイン内フォルダのGit変更を確認">
              Git{isGitStatusLoading ? "…" : ""}
            </th>
          </tr>
        </thead>
        <tbody>
          {folders.map((item, index) => (
            <FolderRow
              key={item.path}
              item={item}
              index={index}
              isSelected={selectedItems.has(item.path)}
              isFocused={focusedIndex === index}
              isDragOver={dragOverPath === item.path}
              latestModified={folderLatestModified[item.path]}
              isLatestModifiedLoading={folderLatestModifiedLoading.has(item.path)}
              gitStatus={gitStatuses[item.path]}
              actions={actions}
            />
          ))}

          {files.map((item, fileIndex) => {
            const index = folders.length + fileIndex;
            return (
              <FileRow
                key={item.path}
                item={item}
                index={index}
                isSelected={selectedItems.has(item.path)}
                isFocused={focusedIndex === index}
                actions={actions}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
