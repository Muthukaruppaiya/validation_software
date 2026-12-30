# Invoice Validation

Accounts tool that reads a supplier invoice copy and separates the fields. The current step is OCR: upload a PDF or photo, and the app returns supplier, buyer, invoice number, date, goods lines, CGST, SGST, IGST, TDS and the bank block.

Supplier code, GL code and head approval are the next step. They are not in this version.

## Run

```powershell
npm install
npm run dev
```

Open http://localhost:5173. The API listens on http://localhost:4000.

The first extract downloads the English OCR language data, so that run needs internet and can take about half a minute. Later reads stay on this machine.

`Try sample bill` uses `server/samples/BILL_COPY.pdf` (Shivalayaa Packs, invoice 26-1424, 25/11/2026).

## Checks

- Same GST state code expects CGST and SGST, and no IGST.
- Different state codes expect IGST only.
- CGST, SGST and IGST amounts are checked against the rate and the taxable value.
- Sub total, tax amount and nett amount are checked against the lines.

## Other commands

```powershell
npm test
npm run extract -w server -- samples/BILL_COPY.pdf
```

Run the extract command from the `server` folder, or pass a full path to the invoice.

## API

- `GET /api/health`
- `POST /api/invoices/extract` with form field `invoice` (PDF or image, max 20 MB)
- `POST /api/invoices/sample`
