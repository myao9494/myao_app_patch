import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { BusinessTripSettings, HolidaySettings } from '../../types/gantt';
import type { OwnerSettings } from '../../hooks/useAppSettings';
import { CalendarSettingsModal } from './CalendarSettingsModal';
import { OwnerSettingsModal } from './OwnerSettingsModal';
import { TemplateManagerModal } from './TemplateManagerModal';
import { TrashModal } from './TrashModal';
import { RedmineSettingsModal } from '../Redmine/RedmineSettingsModal';
import { MAX_LIST_FONT_SIZE, MIN_LIST_FONT_SIZE } from '../../constants/gantt';
import './Header.css';

interface HamburgerMenuProps {
    darkMode: boolean;
    toggleDarkMode: () => void;
    displaySize: number;
    onDisplaySizeChange: (size: number) => void;
    onAutoMoveTasks: () => void;
    onReloadData: () => void;
    onExportCSV: () => void;
    onDiffCompare: () => void; // 差分比較
    isPrintMode: boolean;
    onPrintModeToggle: () => void;
    gridWidth: number;
    onGridWidthChange: (width: number) => void;
    /** 左側のタスクリストの文字の大きさ(px。表示サイズ 100% のとき) */
    listFontSize: number;
    onListFontSizeChange: (size: number) => void;
    obsidianHome: string;
    onObsidianHomeChange: (path: string) => void;
    onShowCsvSyncSummary: () => void;
    holidaySettings: HolidaySettings | null;
    onHolidaySettingsChange: (settings: HolidaySettings) => void;
    businessTripSettings: BusinessTripSettings | null;
    onBusinessTripSettingsChange: (settings: BusinessTripSettings) => void;
    ownerSettings: OwnerSettings;
    /** ゴミ箱から戻す（全データの取り直しまで）。成功したら true */
    onRestoreTrash: (trashId: number) => Promise<boolean>;
    /** 工程行の ▸ で工程を行として開く機能 */
    stepRowsExpandable: boolean;
    onStepRowsExpandableChange: (enabled: boolean) => void;
    /** 土日を休みにするか（false なら土日も稼働日。家で使うとき） */
    weekendsOff: boolean;
    onWeekendsOffChange: (weekendsOff: boolean) => void;
}

export function HamburgerMenu({
    darkMode,
    toggleDarkMode,
    displaySize,
    onDisplaySizeChange,
    onAutoMoveTasks,
    onReloadData,
    onExportCSV,
    onDiffCompare,
    isPrintMode,
    onPrintModeToggle,
    gridWidth,
    onGridWidthChange,
    listFontSize,
    onListFontSizeChange,
    obsidianHome,
    onObsidianHomeChange,
    onShowCsvSyncSummary,
    holidaySettings,
    onHolidaySettingsChange,
    businessTripSettings,
    onBusinessTripSettingsChange,
    ownerSettings,
    onRestoreTrash,
    stepRowsExpandable,
    onStepRowsExpandableChange,
    weekendsOff,
    onWeekendsOffChange,
}: HamburgerMenuProps) {
    const [menuOpen, setMenuOpen] = useState(false);
    const [holidayModalOpen, setHolidayModalOpen] = useState(false);
    const [ownerModalOpen, setOwnerModalOpen] = useState(false);
    const [templateModalOpen, setTemplateModalOpen] = useState(false);
    const [trashModalOpen, setTrashModalOpen] = useState(false);
    const [redmineModalOpen, setRedmineModalOpen] = useState(false);
    const menuRef = useRef<HTMLDivElement>(null);

    // Close menu when clicking outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
                setMenuOpen(false);
            }
        };

        if (menuOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }

        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [menuOpen]);

    const handleAction = (action: () => void) => {
        action();
        setMenuOpen(false);
    };

    const handleOpenHolidayModal = () => {
        setHolidayModalOpen(true);
        setMenuOpen(false);
    };

    return (
        <>
            <div className="menu-container" ref={menuRef}>
                <button
                    className={`hamburger-btn ${menuOpen ? 'active' : ''}`}
                    onClick={() => setMenuOpen(!menuOpen)}
                    title="設定メニュー"
                >
                    <span></span>
                    <span></span>
                    <span></span>
                </button>

                {menuOpen && (
                    <div className="hamburger-menu">
                        <section className="menu-column">
                            <div className="menu-section-label">表示</div>
                            <div className="menu-item">
                                <span className="menu-label">
                                    <span className="icon">🌙</span>
                                    <span>ダークモード</span>
                                </span>
                                <label className="toggle-switch">
                                    <input
                                        type="checkbox"
                                        aria-label="ダークモード"
                                        checked={darkMode}
                                        onChange={toggleDarkMode}
                                    />
                                    <span className="toggle-slider"></span>
                                </label>
                            </div>
                            <div className="menu-item">
                                <span className="menu-label">
                                    <span className="icon">🖨️</span>
                                    <span>印刷モード</span>
                                </span>
                                <label className="toggle-switch">
                                    <input
                                        type="checkbox"
                                        aria-label="印刷モード"
                                        checked={isPrintMode}
                                        onChange={() => handleAction(onPrintModeToggle)}
                                    />
                                    <span className="toggle-slider"></span>
                                </label>
                            </div>
                            <div className="menu-item" title="工程行の ▸ を押すと、工程をふつうの行としても下に出す（工程を行で選んで編集・ドラッグしたいとき）">
                                <span className="menu-label">
                                    <span className="icon">🪜</span>
                                    <span>工程行を開けるようにする</span>
                                </span>
                                <label className="toggle-switch">
                                    <input
                                        type="checkbox"
                                        aria-label="工程行を開けるようにする"
                                        checked={stepRowsExpandable}
                                        onChange={(event) => onStepRowsExpandableChange(event.target.checked)}
                                    />
                                    <span className="toggle-slider"></span>
                                </label>
                            </div>
                            <div className="menu-item size-control">
                                <span className="menu-label">
                                    <span className="icon">📏</span>
                                    <span>表示サイズ</span>
                                </span>
                                <input
                                    type="range"
                                    min="50"
                                    max="200"
                                    aria-label="表示サイズ"
                                    value={displaySize}
                                    onChange={(e) => onDisplaySizeChange(Number(e.target.value))}
                                />
                                <span className="size-value">{displaySize}%</span>
                            </div>
                            <div className="menu-item size-control">
                                <span className="menu-label">
                                    <span className="icon">↔</span>
                                    <span>リスト幅</span>
                                </span>
                                <input
                                    type="range"
                                    min="200"
                                    max="800"
                                    aria-label="リスト幅"
                                    value={gridWidth}
                                    onChange={(e) => onGridWidthChange(Number(e.target.value))}
                                />
                                <span className="size-value">{gridWidth}px</span>
                            </div>
                            <div className="menu-item size-control" title="左側のタスクリスト（タスク名・No.・owner）の文字の大きさ。チャートの中の文字は変えない。表示サイズに合わせて伸び縮みする">
                                <span className="menu-label">
                                    <span className="icon">🔤</span>
                                    <span>文字サイズ</span>
                                </span>
                                <input
                                    type="range"
                                    min={MIN_LIST_FONT_SIZE}
                                    max={MAX_LIST_FONT_SIZE}
                                    aria-label="リストの文字サイズ"
                                    value={listFontSize}
                                    onChange={(e) => onListFontSizeChange(Number(e.target.value))}
                                />
                                <span className="size-value">{listFontSize}px</span>
                            </div>
                        </section>
                        <section className="menu-column">
                            <div className="menu-section-label">設定</div>
                            <div
                                className="menu-item"
                                title="オンにすると、土日も稼働日として数える（工程の稼働日数・ずらし・テンプレートからの作成・自動移動）。家で使うとき用。設定はこのパソコンのデータベースに覚える"
                            >
                                <span className="menu-label">
                                    <span className="icon">🏠</span>
                                    <span>土日も稼働日にする</span>
                                </span>
                                <label className="toggle-switch">
                                    <input
                                        type="checkbox"
                                        aria-label="土日も稼働日にする"
                                        checked={!weekendsOff}
                                        onChange={(event) => onWeekendsOffChange(!event.target.checked)}
                                    />
                                    <span className="toggle-slider"></span>
                                </label>
                            </div>
                            <button
                                className="menu-button"
                                onClick={handleOpenHolidayModal}
                                title="バックエンドの休日ファイルを編集"
                            >
                                <span className="icon">🏖️</span>
                                <span>休日・出張の追加</span>
                            </button>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(() => setOwnerModalOpen(true))}
                                title="オーナーの追加・名前と色の変更・並べ替え"
                            >
                                <span className="icon">👤</span>
                                <span>オーナーの設定</span>
                            </button>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(() => setTemplateModalOpen(true))}
                                title="工程行のテンプレートの名前の変更・削除"
                            >
                                <span className="icon">🧩</span>
                                <span>テンプレートの管理</span>
                            </button>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(() => setRedmineModalOpen(true))}
                                title="Redmine の URL・API キー・登録に使うプロジェクト・自動の確認"
                            >
                                <span className="icon">🎫</span>
                                <span>Redmine の設定</span>
                            </button>
                        </section>
                        <section className="menu-column">
                            <div className="menu-section-label">データ</div>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(onReloadData)}
                            >
                                <span className="icon">🔄</span>
                                <span>データ読み込み</span>
                            </button>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(onAutoMoveTasks)}
                                title="未完了タスクの開始日を今日に移動"
                            >
                                <span className="icon">📅</span>
                                <span>task自動移動</span>
                            </button>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(onExportCSV)}
                            >
                                <span className="icon">📥</span>
                                <span>CSVエクスポート</span>
                            </button>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(onShowCsvSyncSummary)}
                                title="Obsidian保存との差分サマリを表示"
                            >
                                <span className="icon">🗂</span>
                                <span>差分サマリ</span>
                            </button>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(onDiffCompare)}
                                title="CSVファイルと現在のデータを比較"
                            >
                                <span className="icon">📊</span>
                                <span>差分比較</span>
                            </button>
                            <button
                                className="menu-button"
                                onClick={() => handleAction(() => setTrashModalOpen(true))}
                                title="削除したタスク・工程を戻す"
                            >
                                <span className="icon">🗑️</span>
                                <span>ゴミ箱</span>
                            </button>
                        </section>

                        <div className="menu-footer">
                            <label className="menu-path">
                                <span className="menu-label">
                                    <span className="icon">📝</span>
                                    <span>Obsidianホーム</span>
                                </span>
                                <input
                                    type="text"
                                    value={obsidianHome}
                                    onChange={(e) => onObsidianHomeChange(e.target.value)}
                                    placeholder="各端末のObsidian Vault絶対パス"
                                    title="ObsidianのVaultフォルダの絶対パスを指定（PWAでは端末ごとに設定）"
                                />
                            </label>
                            <Link
                                to="/api-guide"
                                target="_blank"
                                className="menu-button guide-link"
                                onClick={() => setMenuOpen(false)}
                            >
                                <span className="icon">📖</span>
                                <span>APIガイド (AI参照用)</span>
                            </Link>
                        </div>
                    </div>
                )}
            </div>

            {holidayModalOpen && (
                <CalendarSettingsModal
                    holidaySettings={holidaySettings}
                    onHolidaySettingsChange={onHolidaySettingsChange}
                    businessTripSettings={businessTripSettings}
                    onBusinessTripSettingsChange={onBusinessTripSettingsChange}
                    onClose={() => setHolidayModalOpen(false)}
                />
            )}

            {ownerModalOpen && (
                <OwnerSettingsModal ownerSettings={ownerSettings} onClose={() => setOwnerModalOpen(false)} />
            )}

            {templateModalOpen && <TemplateManagerModal onClose={() => setTemplateModalOpen(false)} />}

            {redmineModalOpen && <RedmineSettingsModal onClose={() => setRedmineModalOpen(false)} />}

            {trashModalOpen && (
                <TrashModal onRestore={onRestoreTrash} onClose={() => setTrashModalOpen(false)} />
            )}
        </>
    );
}
