/**
 * @vitest-environment jsdom
 * 差分比較（DiffViewer）のテスト: 親子の関係の差分の表示
 **/
import JSZip from 'jszip';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Occurrence, Task } from '../../types/gantt';
import { DiffViewer } from './DiffViewer';

afterEach(cleanup);

function makeTask(id: number, text: string, parent = 0): Task {
  return {
    id, text, start_date: '2026-11-24 00:00:00', end_date: '2026-11-25 00:00:00', duration: 1,
    progress: 0, parent, kind_task: 1, owner_id: 0, sortorder: 0,
  };
}

const TASK_CSV = 'id,text,start_date,end_date,duration,progress,parent,kind_task,owner_id,sortorder\n'
  + '1,設計,2026-11-24 00:00:00,2026-11-25 00:00:00,1,0,0,2,0,0\n'
  + '2,共通,2026-11-24 00:00:00,2026-11-25 00:00:00,1,0,0,2,0,1\n'
  + '3,ボルト,2026-11-24 00:00:00,2026-11-25 00:00:00,1,0,1,1,0,0\n';
const OCCURRENCE_CSV = 'id,parent_id,child_id,sortorder,find_no,note,is_primary\n1,1,3,0,10,,1\n';

async function zipFile(files: Record<string, string>): Promise<File> {
  const zip = new JSZip();
  for (const [name, content] of Object.entries(files)) zip.file(name, content);
  return new File([await zip.generateAsync({ type: 'arraybuffer' })], 'gantt_data.zip');
}

const tasks = [makeTask(1, '設計'), makeTask(2, '共通'), makeTask(3, 'ボルト', 1)];
const occurrences: Occurrence[] = [
  { id: 1, parent_id: 1, child_id: 3, sortorder: 0, find_no: '11', note: null, is_primary: true },
  { id: 2, parent_id: 2, child_id: 3, sortorder: 0, find_no: null, note: null, is_primary: false },
];

function selectFile(file: File) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

/** 元に戻す操作の関数（ここでは呼ばない） */
const handlers = () => ({
  onClose: vi.fn(),
  onTaskUpdate: vi.fn(),
  onTaskCreate: vi.fn(),
  onTaskDelete: vi.fn(),
  onRefreshData: vi.fn(),
});

describe('DiffViewer', () => {
  it('エクスポートの ZIP に親子の関係があれば、その差分も出すこと', async () => {
    render(<DiffViewer currentTasks={tasks} currentOccurrences={occurrences} {...handlers()} />);

    selectFile(await zipFile({ 'gantt_tasks_1.csv': TASK_CSV, 'gantt_occurrences_1.csv': OCCURRENCE_CSV }));

    expect(await screen.findByText('親子の関係（2件）')).toBeTruthy();
    expect(screen.getByText('[2] 共通 の下の [3] ボルト')).toBeTruthy(); // 追加
    expect(screen.getByText('番号: 10 → 11')).toBeTruthy(); // 変更
  });

  it('親子の関係のファイルがない ZIP では、親子の関係の欄を出さないこと', async () => {
    render(<DiffViewer currentTasks={tasks} currentOccurrences={occurrences} {...handlers()} />);

    selectFile(await zipFile({ 'gantt_tasks_1.csv': TASK_CSV }));

    await waitFor(() => expect(document.querySelector('.diff-summary')).not.toBeNull());
    expect(screen.queryByText(/親子の関係（/)).toBeNull();
  });
});
