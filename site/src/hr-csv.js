'use strict';

(function (root) {
  function csvCell(value) {
    const raw = String(value ?? '');
    // Keep untrusted names and notes from becoming spreadsheet formulas.
    const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(raw) ? `\t${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  }

  function makeHrCsv(headers, rows) {
    if (!Array.isArray(headers) || !Array.isArray(rows) ||
        rows.some((row) => !Array.isArray(row) || row.length !== headers.length)) {
      throw new Error('CSV 열과 행을 확인하세요.');
    }
    return '\uFEFF' + [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  function safeFilename(filename) {
    const base = String(filename ?? '').replace(/[\\/:*?"<>|\x00-\x1F]/g, '-')
      .replace(/^\.+|\.+$/g, '').trim().slice(0, 120);
    return `${base || '인사관리-기록'}${base.toLowerCase().endsWith('.csv') ? '' : '.csv'}`;
  }

  function downloadHrCsv(filename, headers, rows) {
    const blob = new Blob([makeHrCsv(headers, rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeFilename(filename);
    link.hidden = true;
    document.body.append(link);
    try { link.click(); } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }

  root.downloadHrCsv = downloadHrCsv;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { makeHrCsv, safeFilename };
  }
})(globalThis);
