import xlsx from 'xlsx';

const wb = xlsx.readFile(String.raw`C:\Users\babas\Downloads\sravnqwane na ceni.xlsx`);
for (const name of wb.SheetNames) {
  const sheet = wb.Sheets[name];
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '' });
  console.log(`=== Sheet: ${name} (${rows.length} rows) ===`);
  rows.slice(0, 80).forEach((r, i) => console.log(i, JSON.stringify(r)));
  if (rows.length > 80) console.log(`... and ${rows.length - 80} more rows`);
}
