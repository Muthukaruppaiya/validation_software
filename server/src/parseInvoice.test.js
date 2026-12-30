import assert from "node:assert/strict";
import test from "node:test";
import { buyerGstinFromText } from "./buyerGstin.js";
import { isContinuation } from "./extractInvoice.js";
import { parseAmount, parseInvoice, repairGstin } from "./parseInvoice.js";

const SAMPLE = `
Page 1 of 1 Original
SHIVALAYAA PACKS AND PRINTERS
232-N, NATHAN COMPLEX
6TH CROSS STREET, GANDHIPURAM
COIMBATORE - 641012
9842256096,0422-2481414
kh833736@gmail.com
GSTIN : 33ANPPK1688N1ZB
TAX INVOICE
To
ABT MARUTHI (POL)
NPT / MCET CAMPUS,
UDUMALPET ROAD
POLLACHI
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. Invoice Date
26-1424 25/11/2026
D.C.No. D.C. Date
P.O. No. P.O. Date
Dispatch Thro Destination
No. of Articles
Delivery Address
HSN/SAC Code Description of Goods Quantity Rate Tax Rate % Amount
49111090 ADVERTISING MATERIALS 1 Nos. 1,100.00 18.00 1,100.00
STANDY 512.5
TAX Details
Tax Rate Sales Value SGST CGST IGST
18.00 % 1,100.00 99.00 99.00
Sub Total 1,100.00
Tax Amount 198.00
Total 1,100.00 99.00 99.00 Nett Amount 1,298.00
RUPEES ONE THOUSAND TWO HUNDRED NINETY EIGHT ONLY.
Bank Details For Payment
Pay : HDFC BANK LTD
A/c.No : 15882000000485
IFSC Code : HDFC0001588
Branch : GANDHIPURAM
`;

test("parses the sample tax invoice fields", () => {
  const invoice = parseInvoice(SAMPLE);

  assert.equal(invoice.supplier.name, "SHIVALAYAA PACKS AND PRINTERS");
  assert.equal(invoice.supplier.gstin, "33ANPPK1688N1ZB");
  assert.equal(invoice.supplier.stateCode, "33");
  assert.equal(invoice.supplier.email, "kh833736@gmail.com");
  assert.match(invoice.supplier.phone, /9842256096/);
  assert.match(invoice.supplier.address, /COIMBATORE/);

  assert.equal(invoice.buyer.name, "ABT MARUTHI (POL)");
  assert.equal(invoice.buyer.gstin, "33AABCA8398K1ZA");
  assert.match(invoice.buyer.address, /POLLACHI/);

  assert.equal(invoice.invoice.number, "26-1424");
  assert.equal(invoice.invoice.date, "25/11/2026");
  assert.equal(invoice.invoice.dateIso, "2026-11-25");
  assert.equal(invoice.invoice.documentType, "TAX INVOICE");
  assert.equal(invoice.invoice.poNumber, null);

  assert.equal(invoice.lines.length, 1);
  assert.equal(invoice.lines[0].hsnSac, "49111090");
  assert.match(invoice.lines[0].description, /ADVERTISING MATERIALS/);
  assert.match(invoice.lines[0].description, /STANDY 512.5/);
  assert.equal(invoice.lines[0].quantity, 1);
  assert.equal(invoice.lines[0].rate, 1100);
  assert.equal(invoice.lines[0].taxRatePercent, 18);
  assert.equal(invoice.lines[0].amount, 1100);

  assert.equal(invoice.tax.rows.length, 1);
  assert.equal(invoice.tax.rows[0].taxableValue, 1100);
  assert.equal(invoice.tax.rows[0].sgstAmount, 99);
  assert.equal(invoice.tax.rows[0].cgstAmount, 99);
  assert.equal(invoice.tax.rows[0].sgstRatePercent, 9);
  assert.equal(invoice.tax.rows[0].cgstRatePercent, 9);
  assert.equal(invoice.tax.rows[0].igstRatePercent, 0);

  assert.equal(invoice.totals.subTotal, 1100);
  assert.equal(invoice.totals.taxAmount, 198);
  assert.equal(invoice.totals.netAmount, 1298);
  assert.match(invoice.totals.amountInWords, /ONE THOUSAND TWO HUNDRED NINETY EIGHT ONLY/i);

  assert.equal(invoice.bank.name, "HDFC BANK LTD");
  assert.equal(invoice.bank.accountNumber, "15882000000485");
  assert.equal(invoice.bank.ifsc, "HDFC0001588");
  assert.equal(invoice.bank.branch, "GANDHIPURAM");
  assert.equal(invoice.tds, null);

  const failed = invoice.checks.filter((check) => check.status === "fail");
  assert.deepEqual(
    failed.map((check) => check.id),
    []
  );
});

test("reads invoice number and date from the same line", () => {
  const invoice = parseInvoice(`
GSTIN : 33ANPPK1688N1ZB
TAX INVOICE
To
ABC STORES
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. 26-1424 Invoice Date 25/11/2026
HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 PAPER 2 Nos. 500.00 18.00 1,000.00
Tax Rate Sales Value SGST CGST IGST
18.00 % 1,000.00 90.00 90.00
Sub Total 1,000.00
Tax Amount 180.00
Nett Amount 1,180.00
`);
  assert.equal(invoice.invoice.number, "26-1424");
  assert.equal(invoice.invoice.dateIso, "2026-11-25");
  assert.equal(invoice.lines[0].amount, 1000);
  assert.equal(invoice.tax.rows[0].cgstAmount, 90);
});

test("treats a different state code as IGST", () => {
  const invoice = parseInvoice(`
OUTSTATE SUPPLIERS
GSTIN : 33ANPPK1688N1ZB
TAX INVOICE
To
KERALA MOTORS
Party's GSTIN : 32AABCA8398K1ZC
Invoice No. 10 Invoice Date 01/12/2026
Tax Rate Sales Value SGST CGST IGST
18.00 % 1,100.00 0.00 0.00 198.00
Sub Total 1,100.00
Tax Amount 198.00
Nett Amount 1,298.00
`);
  assert.equal(invoice.tax.rows[0].igstAmount, 198);
  assert.equal(invoice.tax.rows[0].igstRatePercent, 18);
  assert.equal(invoice.checks.find((check) => check.id === "supply-type").status, "pass");
});

test("flags a CGST amount that does not match the rate", () => {
  const invoice = parseInvoice(`
SHIVALAYAA PACKS AND PRINTERS
GSTIN : 33ANPPK1688N1ZB
To
ABT MARUTHI (POL)
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. 26-1424 Invoice Date 25/11/2026
Tax Rate Sales Value SGST CGST IGST
18.00 % 1,100.00 99.00 90.00
Sub Total 1,100.00
Tax Amount 189.00
Nett Amount 1,289.00
`);
  assert.equal(invoice.checks.find((check) => check.id === "cgst-0").status, "fail");
  assert.equal(invoice.checks.find((check) => check.id === "tax-total").status, "pass");
});

test("reads a TDS line and repairs a noisy GSTIN", () => {
  assert.equal(repairGstin("33ANPPKI688N1ZB"), "33ANPPK1688N1ZB");
  assert.equal(parseAmount("1,100,00"), 1100);
  assert.equal(parseAmount("1,298.00"), 1298);

  const invoice = parseInvoice(`
GSTIN : 33ANPPKI688N1ZB
To
ABT MARUTHI
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. 9 Invoice Date 02/01/2026
Tax Rate Sales Value SGST CGST IGST
18 % 1000.00 90.00 90.00
Sub Total 1000.00
Tax Amount 180.00
Nett Amount 1180.00
TDS u/s 194C 1% 10.00
`);
  assert.equal(invoice.supplier.gstin, "33ANPPK1688N1ZB");
  assert.equal(invoice.tds.section, "194C");
  assert.equal(invoice.tds.ratePercent, 1);
  assert.equal(invoice.tds.amount, 10);
  assert.equal(invoice.checks.find((check) => check.id === "tds").status, "pass");
});

const SCAN = `
Shivalayaa) SHIVALAYAA PACKS AND PRINTERS      (@<cleCl   |
232-N, NATHAN COMPLEX
6TH CROSS STREET, GANDHIPURAM
certified company                                  COIMBATORE - 641012
9842256096,0422-2481414
kh833736@gmail.com
GSTIN : 33ANPPK 1688N1ZB
TAX INVOICE
Ta                                                                Q        a              avaice No.                          Invoice Date
ABT MARUTHI (POL)                            &      QY    Mea   | 26-1424                .          25/11/2026
NPT / MCET CAMPUS,                oN   >      |D.C.No.              D.C. Date
UDUMALPET ROAD            \\) Koad    ee]
[POLLACHI                                                 c                    {P.0. No.                           P.O. Date
Party's GSTIN :  33AABCA8398K1ZA
Delivery Address
BE a eet UU SUELO SI
9111090 | ADVERTISING MATERIALS                1 Nos.      1,100,00) | 18.00  |            1,100.00
| STANDY 512.5
TAX Details                                                                                                           Sub Total                                1,100.00
Tax Rate Sales Value          SGST  CGST              IGST                              Tax Amount                             198.00
[1800 % 1,100.00          99.00            99.00
Nek Amoi        |       1,298.00
Rus ONE THOUSAND TWO HUNDRED NINETY EIGHT ony
Pay : HDFC BANK LTD
A/c.No : 15882000000485
IFSC Code : HDFC0001588
Branch : GANDHIPURAM
`;

test("separates fields from the real scan OCR", () => {
  const invoice = parseInvoice(SCAN);
  assert.equal(invoice.supplier.name, "SHIVALAYAA PACKS AND PRINTERS");
  assert.equal(invoice.supplier.gstin, "33ANPPK1688N1ZB");
  assert.equal(invoice.supplier.email, "kh833736@gmail.com");
  assert.match(invoice.supplier.address, /COIMBATORE/);
  assert.equal(invoice.buyer.name, "ABT MARUTHI (POL)");
  assert.equal(invoice.buyer.gstin, "33AABCA8398K1ZA");
  assert.equal(invoice.buyer.address, "NPT / MCET CAMPUS, UDUMALPET ROAD, POLLACHI");
  assert.equal(invoice.invoice.number, "26-1424");
  assert.equal(invoice.invoice.dateIso, "2026-11-25");
  assert.equal(invoice.invoice.dcNumber, null);
  assert.equal(invoice.invoice.dispatchThrough, null);
  assert.equal(invoice.invoice.destination, null);
  assert.equal(invoice.lines[0].hsnSac, "9111090");
  assert.equal(invoice.lines[0].description, "ADVERTISING MATERIALS STANDY 512.5");
  assert.equal(invoice.lines[0].quantity, 1);
  assert.equal(invoice.lines[0].rate, 1100);
  assert.equal(invoice.lines[0].amount, 1100);
  assert.equal(invoice.tax.rows[0].cgstAmount, 99);
  assert.equal(invoice.tax.rows[0].sgstAmount, 99);
  assert.equal(invoice.tax.rows[0].cgstRatePercent, 9);
  assert.equal(invoice.totals.netAmount, 1298);
  assert.match(invoice.totals.amountInWords, /TWO HUNDRED NINETY EIGHT/i);
  assert.equal(invoice.bank.name, "HDFC BANK LTD");
  assert.equal(invoice.bank.accountNumber, "15882000000485");
  assert.equal(invoice.bank.ifsc, "HDFC0001588");
  assert.equal(invoice.bank.branch, "GANDHIPURAM");
  assert.equal(invoice.checks.find((check) => check.id === "supply-type").status, "pass");
  assert.equal(invoice.checks.find((check) => check.id === "hsn-0").status, "fail");
});

test("reads a hash invoice number and the Bill To GSTIN as the client", () => {
  const invoice = parseInvoice(`
SAHAY RACKS PRIVATE LIMITED
Thoothukudi Tamil Nadu 628002
India
GSTIN 33ANPPK1688N1ZB
enquiry@sahayracks.net
# : INV-26-27-518
Invoice Date : 11-11-2026
Terms : Due on Receipt
Due Date : 11-11-2026
P.O.# : 262058
E-Way Bills : 332014432525
Bill To
ABT LIMITED
180, RACE COURSE ROAD
COIMBATORE
Coimbatore
641018 Tamil Nadu
India
GSTIN 33AABCA8398K1ZA
`);

  assert.equal(invoice.invoice.number, "INV-26-27-518");
  assert.equal(invoice.invoice.date, "11/11/2026");
  assert.equal(invoice.invoice.dateIso, "2026-11-11");
  assert.equal(invoice.invoice.poNumber, "262058");
  assert.equal(invoice.supplier.gstin, "33ANPPK1688N1ZB");
  assert.equal(invoice.supplier.email, "enquiry@sahayracks.net");
  assert.equal(invoice.buyer.name, "ABT LIMITED");
  assert.equal(invoice.buyer.gstin, "33AABCA8398K1ZA");
  assert.match(invoice.buyer.address, /RACE COURSE ROAD/);
  assert.match(invoice.buyer.address, /641018/);
  assert.equal(invoice.checks.find((check) => check.id === "buyer-gstin").status, "pass");
  assert.equal(invoice.checks.find((check) => check.id === "invoice-number").status, "pass");
});

test("keeps the client GSTIN when Billed To is read before the supplier", () => {
  const invoice = parseInvoice(`
Billed To
ABT LIMITED
180, RACE COURSE ROAD
COIMBATORE
CSTIN 33AABCA8398K1ZA
SAHAY RACKS PRIVATE LIMITED
GSTIN 33ANPPK1688N1ZB
# INV-26-27-518
Invoice Date : 11-11-2026
`);

  assert.equal(invoice.invoice.number, "INV-26-27-518");
  assert.equal(invoice.buyer.name, "ABT LIMITED");
  assert.equal(invoice.buyer.gstin, "33AABCA8398K1ZA");
  assert.equal(invoice.supplier.name, "SAHAY RACKS PRIVATE LIMITED");
  assert.equal(invoice.supplier.gstin, "33ANPPK1688N1ZB");
  assert.doesNotMatch(invoice.supplier.address || "", /RACE COURSE/);
});

test("reads a hash invoice number from the next column and the later GSTIN as the client", () => {
  const invoice = parseInvoice(`
SAHAY RACKS PRIVATE LIMITED
GSTIN 33AAXC52624112Z
#                                                    :INV-26-27-518          Place Of Supply
Invoice Date                  :11-11-2026
ABT LIMITED
180, RACE COURSE ROAD
COIMBATORE
641018 Tamil Nadu
India
GSTIN 33AABCAB398K1ZA
`);

  assert.equal(invoice.invoice.number, "INV-26-27-518");
  assert.equal(invoice.invoice.dateIso, "2026-11-11");
  assert.equal(invoice.supplier.gstin, "33AAXCS2624J1ZZ");
  assert.equal(invoice.buyer.gstin, "33AABCA8398K1ZA");
  assert.equal(invoice.buyer.name, "ABT LIMITED");
  assert.match(invoice.buyer.address, /RACE COURSE ROAD/);
  assert.match(invoice.buyer.address, /641018/);
});

test("reads a Tally sales invoice with the values under the labels", () => {
  const invoice = parseInvoice(`
Lotus Tech Computers                                            Invoice No.                           Dated
138,Nehru Street,                                                       084                             25-Nov-2026
GSTIN 7 UIN : 33BQUPP8499M1ZH
Consignee                                                                                Buyer's Order No.                      Dated
ABT MARUTI (A DIVISIONOF ABTLTD)             262453                       25-Nov-2026
180,RACE COURSE ROAD,                                       Despatch Document No.
COIMBATORE 641 018
Supplied to ABT PARCEL SERVICE
Description of Goods   Quantity     Rate     per      Amount
D Link 24 Port Network Unmanaged Gigabit Switch                      1no 550000 no         5,500.00
S.No: TM7Z166001084
D Link 22U Network Rack                                                 1no 24700.00/ no       24,700.00
22U 600W x 1000D
Output CGST 9%                     9%         2,718.00
Output SGST 9%                     9%         2,718.00
Transport Charges                                            3,460.00
Total                                          2 no          39,096.00
Amount Chargeable (in words)
Rs. Thirty Nine Thousand Ninety Six Only
`);

  assert.equal(invoice.invoice.number, "084");
  assert.equal(invoice.invoice.date, "25/11/2026");
  assert.equal(invoice.invoice.dateIso, "2026-11-25");
  assert.equal(invoice.supplier.gstin, "33BQUPP8499M1ZH");
  assert.equal(invoice.buyer.name, "ABT MARUTI (A DIVISIONOF ABTLTD)");
  assert.match(invoice.buyer.address, /RACE COURSE ROAD/);
  assert.match(invoice.buyer.address, /641 018/);
  assert.equal(invoice.lines.length, 3);
  assert.match(invoice.lines[0].description, /Gigabit Switch/);
  assert.equal(invoice.lines[0].quantity, 1);
  assert.equal(invoice.lines[0].rate, 5500);
  assert.equal(invoice.lines[0].amount, 5500);
  assert.equal(invoice.lines[0].taxRatePercent, 18);
  assert.match(invoice.lines[1].description, /Network Rack/);
  assert.match(invoice.lines[1].description, /22U 600W/);
  assert.equal(invoice.lines[1].rate, 24700);
  assert.equal(invoice.lines[1].amount, 24700);
  assert.equal(invoice.lines[2].description, "Transport Charges");
  assert.equal(invoice.lines[2].amount, 3460);
  assert.equal(invoice.lines[2].taxRatePercent, 0);
  assert.equal(invoice.totals.netAmount, 39096);
  assert.match(invoice.totals.amountInWords, /THIRTY NINE THOUSAND NINETY SIX ONLY/i);
  assert.equal(invoice.tax.rows[0].cgstAmount, 2718);
  assert.equal(invoice.tax.rows[0].sgstAmount, 2718);
  assert.equal(invoice.tax.rows[0].cgstRatePercent, 9);
  assert.equal(invoice.tax.rows[0].sgstRatePercent, 9);
  assert.equal(
    buyerGstinFromText("GSTIN : 33AABCAB398K1ZA\nSupplied to : ABT MARUTI", "33BQUPP8499M1ZH"),
    "33AABCA8398K1ZA"
  );
});

test("reads goods lines from the second page of an invoice", () => {
  const invoice = parseInvoice(`
TAX INVOICE
GSTIN : 33ANPPK1688N1ZB
To
ABT MARUTHI (POL)
Party's GSTIN : 33AABCA8398K1ZA
Invoice No. 26-1424 Invoice Date 25/11/2026
HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 PAPER 1 Nos. 500.00 18.00 500.00
Sub Total 500.00

HSN Description of Goods Quantity Rate Tax Rate % Amount
49111090 STICKER 2 Nos. 100.00 18.00 200.00
Tax Rate Sales Value SGST CGST IGST
18.00 % 700.00 63.00 63.00
Sub Total 700.00
Tax Amount 126.00
Nett Amount 826.00
`);

  assert.equal(invoice.lines.length, 2);
  assert.equal(invoice.lines[0].description, "PAPER");
  assert.equal(invoice.lines[1].amount, 200);
  assert.equal(invoice.totals.subTotal, 700);
  assert.equal(invoice.totals.netAmount, 826);
  assert.equal(invoice.tax.rows[0].taxableValue, 700);
  assert.equal(isContinuation({ text: "Description of Goods Quantity Amount\n49111090 STICKER 1 Nos. 100.00 18 100.00\nCGST", score: 1 }), true);
  assert.equal(isContinuation({ text: "49111090 STICKER 1 Nos. 200.00 18 200.00\nSub Total 200.00", score: 0 }), true);
  assert.equal(isContinuation({ text: "PURCHASE ORDER\nQty 1 Amount 100", score: 1 }), false);
  assert.equal(isContinuation({ text: "   ", score: 0 }), false);
});

test("reads a Zoho item table without using the sizes as HSN codes", () => {
  const invoice = parseInvoice(`
TAX INVOICE
# Item & Description HSN/SAC Qty Rate CGST SGST Amount
1 SM3-915Lx3000Dx2400H- 94032010 1.0000 11,865.18 9% 1,067.87 9% 1,067.87 11,865.18
9 Panels - 32 Location
2 SM4-915Lx 450 D x 2400 H- 94032010 1.0000 15,501.87 9% 1,395.17 9% 1,395.17 15,501.87
12 B-7-1800 Lx 1800 Dx 2400 H- 94032010 20000 40,040.04 9% 7,207.21 9% 7,207.21 80,080.08
3 SM5-915Lx450D x 2400H- 5403201 1.0000 Tazrees 9% fasdsa 9% 1.28454 1427262
5 SM7-915Lx450Dx2400H- 9403201 © 2.0000 12,524.30 9% 2,254.37 9% 2,254.37 25,048.60
9 B3-2400Lx900D x 2400 H- 9403201 1.0000 26,704.40 9% 2,403.40 9% 2,403.40 26,704.40 1
14 Stay Angle 7216993 1.0000 1,15050 9% T10355 9% 10355 1,150.50
72169930 1,150.50 9% 103.55
Sub Total 1,08,597.63
Total Taxable Amount 1,08,597.63
CGST9 (9%) 9,773.79
SGST9 (9%) 9,773.79
Rounding -0.01
Total 24,19,353.20
Indian Rupee One Lakh Twenty Eight Thousand One Hundred Forty Five and Twenty Paise Only
`);

  assert.equal(invoice.lines.length, 7);
  assert.equal(invoice.lines[0].hsnSac, "94032010");
  assert.match(invoice.lines[0].description, /SM3-915Lx3000Dx2400H/);
  assert.match(invoice.lines[0].description, /9 Panels - 32 Location/);
  assert.equal(invoice.lines[0].quantity, 1);
  assert.equal(invoice.lines[0].rate, 11865.18);
  assert.equal(invoice.lines[0].amount, 11865.18);
  assert.equal(invoice.lines[0].taxRatePercent, 18);
  assert.equal(invoice.lines[1].hsnSac, "94032010");
  assert.equal(invoice.lines[2].quantity, 2);
  assert.equal(invoice.lines[2].amount, 80080.08);
  assert.equal(invoice.lines.find((line) => /SM5/.test(line.description)).hsnSac, "94032010");
  assert.equal(invoice.lines.find((line) => /SM5/.test(line.description)).amount, 14272.62);
  assert.equal(invoice.lines.find((line) => /SM7/.test(line.description)).quantity, 2);
  assert.equal(invoice.lines.find((line) => /SM7/.test(line.description)).amount, 25048.6);
  assert.equal(invoice.lines.find((line) => /B3-/.test(line.description)).amount, 26704.4);
  assert.equal(invoice.lines.find((line) => /Stay Angle/.test(line.description)).hsnSac, "72169930");
  assert.equal(invoice.lines.find((line) => /Stay Angle/.test(line.description)).amount, 1150.5);
  assert.equal(invoice.tax.rows.length, 1);
  assert.equal(invoice.tax.rows[0].taxableValue, 108597.63);
  assert.equal(invoice.tax.rows[0].cgstAmount, 9773.79);
  assert.equal(invoice.tax.rows[0].sgstRatePercent, 9);
  assert.equal(invoice.tax.rows[0].taxRatePercent, 18);
  assert.equal(invoice.totals.netAmount, 128145.2);
  assert.equal(invoice.checks.filter((check) => /1111|100%|5044/.test(check.label)).length, 0);
});

test("reads transport charges and the nett amount written in words", () => {
  const invoice = parseInvoice(`
Sales Invoice
Invoice No. 084
Dated 25-Nov-2026
Description of Goods Quantity Rate per Amount
i Transport Charges 3,460.00
Amount Chargeable (in words)
Rs. Thirty Nine Thousand Ninety Six Only
`);

  assert.equal(invoice.lines.at(-1).description, "Transport Charges");
  assert.equal(invoice.lines.at(-1).amount, 3460);
  assert.equal(invoice.lines.at(-1).taxRatePercent, 0);
  assert.equal(invoice.totals.netAmount, 39096);
  assert.equal(invoice.invoice.poNumber, null);
});

test("does not treat the only Bill To GSTIN as the supplier", () => {
  const invoice = parseInvoice(`
SAHAY RACKS
GSTIN 33AACS2624J1ZZ
# : INV-26-27-518
Invoice Date : 11-11-2026
Bill To
ABT LIMITED
180, RACE COURSE ROAD
COIMBATORE
GSTIN 33AABCA8398K1ZA
`);

  assert.equal(invoice.invoice.number, "INV-26-27-518");
  assert.equal(invoice.buyer.gstin, "33AABCA8398K1ZA");
  assert.equal(invoice.buyer.name, "ABT LIMITED");
  assert.equal(invoice.supplier.gstin, null);
});

test("reads a service tax invoice with the number under the title and both GSTIN columns", () => {
  const invoice = parseInvoice(`
TAX INVOICE
INV-1792652412135
Invoice Date: 22 Oct 2026
FROM  BILL TO
Ivintech  Sukadhaa Impex Pvt Ltd
1/57 Vaduganathar Kovil Thottam,  1st Floor, VPSA Mill Street,
Mavuthampathi, Coimbatore, TN 641105, India  Near Nattathi Hospital, Theni,
Tel: +91 87785 08408  Tamil Nadu (State Code: 33)
Email: info@ivintech.net  Phone: 90439 04425
GSTIN: 33EMBPK1875E1Z9  GSTIN: 33ABTCS8559D1ZS
# Description  Amount
1 Cloud Virtual Machine  5,180.00
vCPU: 2
RAM: 8 GB
Storage: 160 GB SSD
Subtotal  5,180.00
SGST (9%)  466.00
CGST (9%)  466.00
GST Total (18%)  932.00
Discount -112.00
Total  6,000.00
Amount in words: Rupees Six Thousand Only
`);

  assert.equal(invoice.invoice.number, "INV-1792652412135");
  assert.equal(invoice.invoice.date, "22/10/2026");
  assert.equal(invoice.supplier.gstin, "33EMBPK1875E1Z9");
  assert.equal(invoice.supplier.name, "Ivintech");
  assert.equal(invoice.supplier.email, "info@ivintech.net");
  assert.equal(invoice.buyer.gstin, "33ABTCS8559D1ZS");
  assert.equal(invoice.buyer.name, "Sukadhaa Impex Pvt Ltd");
  assert.equal(invoice.lines.length, 1);
  assert.match(invoice.lines[0].description, /Cloud Virtual Machine/);
  assert.match(invoice.lines[0].description, /vCPU: 2/);
  assert.equal(invoice.lines[0].amount, 5180);
  assert.equal(invoice.totals.subTotal, 5180);
  assert.equal(invoice.totals.taxAmount, 932);
  assert.equal(invoice.totals.discount, -112);
  assert.equal(invoice.totals.netAmount, 6000);
  assert.equal(invoice.tax.rows[0].cgstAmount, 466);
  assert.equal(invoice.tax.rows[0].sgstAmount, 466);
  assert.equal(invoice.checks.find((check) => check.id === "invoice-number").status, "pass");
  assert.equal(invoice.checks.find((check) => check.id === "line-items").status, "pass");
  assert.equal(invoice.checks.find((check) => check.id === "net-amount").status, "pass");
});

test("reads a watch-service bill with a blank customer GSTIN and an HSN breakup", () => {
  const invoice = parseInvoice(`
TAX INVOICE
ZIMSON Watch Store
84 Cross Cut Rd, Ram Nagar, Coimbatore, Tamil Nadu 641012
frontdesk.cbe@zimson.net
33AAACZ8566D1ZN
Customer Name : Mr. ELIZAK
GSTIN Number HE
Invoice No : BRO26-27010
Invoice Date : 15/12/2026
1 Spare SCREW x3 73181500 1,497.30 1 1,497.30
HSN/SAC Description Taxable Amount CGST (0.09%) SGST (0.09%) Total Tax
73181500 Spare parts 1.497 30 135 1:35 2.70
Gross Amount : 1,497.30
Tax Amount : 22.70
Round off : 20.00
Net Payable : 1,500.00
One Thousand Five Hundred Rupees Only
`);

  assert.equal(invoice.invoice.number, "BRO26-27010");
  assert.equal(invoice.invoice.date, "15/12/2026");
  assert.match(invoice.supplier.name, /ZIMSON WATCH STORE/i);
  assert.equal(invoice.supplier.gstin, "33AAACZ8566D1ZN");
  assert.equal(invoice.buyer.name, "Mr. ELIZAK");
  assert.equal(invoice.buyer.gstin, null);
  assert.equal(invoice.checks.find((check) => check.id === "buyer-gstin").status, "skip");
  assert.equal(invoice.lines.length, 1);
  assert.equal(invoice.lines[0].hsnSac, "73181500");
  assert.match(invoice.lines[0].description, /SCREW x3/i);
  assert.equal(invoice.lines[0].amount, 1497.3);
  assert.equal(invoice.tax.rows[0].cgstAmount, 1.35);
  assert.equal(invoice.tax.rows[0].sgstAmount, 1.35);
  assert.equal(invoice.tax.rows[0].cgstRatePercent, 0.09);
  assert.equal(invoice.totals.subTotal, 1497.3);
  assert.equal(invoice.totals.taxAmount, 2.7);
  assert.equal(invoice.totals.roundOff, 0);
  assert.equal(invoice.totals.netAmount, 1500);
  assert.equal(invoice.checks.find((check) => check.id === "line-items").status, "pass");
  assert.equal(invoice.checks.find((check) => check.id === "net-amount").status, "pass");
});

test("reads noisy Bharat Enterprises & Airtechnics OCR formats without breaking split tax or roundoff", () => {
  const bharat = parseInvoice(`
Els at 0 Ss ee» TT eT EES
Bharat Enterprises
No.15B, Siva sakthi nagar, 1st street, Chennai Tamil Nadu 600099 India
Bharat Enterprises SSTINI3AGUPAZISARIZQ TAX INVOICE
Invoices + BE/26-27/329 | Place Of Supply : Tamil Nadu (33)
Invoice Date :01.09.2026
| 1 | DH824G 850790 | 1.0 1,200.00 | 960.00 | 9% 86.40 | 9% | 86.40 1,132.80
2 | DHB17G | 903289 | 1.0 | 4,900.00 | 3,920.00 9% | 352.80 9% | 35280 | 4,625.60
SubTotal | 9,400.00 | 439.20 439.20
Indian Rupee Five Thousand Seven Hundred Fifty-Eight Only Total 5,758.40
`);
  assert.equal(bharat.invoice.number, "BE/26-27/329");
  assert.equal(bharat.invoice.date, "01/09/2026");
  assert.match(bharat.supplier.name, /Bharat Enterprises/i);
  assert.equal(bharat.tax.rows.length, 1);
  assert.equal(bharat.tax.rows[0].cgstAmount, 439.2);
  assert.equal(bharat.tax.rows[0].sgstAmount, 439.2);

  const airtechnics = parseInvoice(`
Airtechnics
No 60, Sakthi Nagar Ramanathapuram Coimbatore -641045
GSTIN: 33BCEPC7792Q1Z1 State: 33-Tamil Nadu
Invoice No.: AT/26-27/167
Date: 12-11-2026
Sub Total 234,550.40
SGST 29,280.00 9.0% ¥2,635.20 Round off 2040
CGST ¥ 29,280.00 9.0% 2,635.20
Total 34,550.00
Thirty Four Thousand Five Hundred and Fifty Rupees only
`);
  assert.equal(airtechnics.invoice.number, "AT/26-27/167");
  assert.equal(airtechnics.invoice.date, "12/11/2026");
  assert.match(airtechnics.supplier.name, /Airtechnics/i);
  assert.equal(airtechnics.tax.rows[0].taxableValue, 29280);
  assert.equal(airtechnics.totals.subTotal, 29280);
  assert.equal(airtechnics.totals.roundOff, -0.4);
  assert.equal(airtechnics.totals.netAmount, 34550);
});

test("recognizes Lotus Tech Computers supplier name and taxable subtotal from Tally Sales Invoice", () => {
  const invoice = parseInvoice(`
-.. Saleslnvoice
Lotus Tech Computers | Invoice No. Dated
138,Nehru Street, 084 | 25-Nov-2026 |
GSTIN / UIN : 33BQUPP8499M1ZH
| Consignee Buyer's Order No. Dated
ABT MARUTI ( A DIVISION OF ABT LTD ) 262453 25-Nov-2026
COIMBATORE 641 018
GSTIN : 33AABCA8398K1ZA
Description of Goods Quantity Rate per Amount
D Link 24 Port Network Unmanaged Gigabit Switch 1 no 5,500.00 no 5,500.00
D Link 22U Network Rack 1 no 24,700.00 no 24,700.00
30,200.00
Output CGST 9% 9 % 2,718.00
Output SGST 9% 9 % 2,718.00
Transport Charges 3,460.00
Total 2 no 39,096.00
Rs. Thirty Nine Thousand Ninety Six Only
`);
  assert.equal(invoice.invoice.documentType, "SALES INVOICE");
  assert.match(invoice.supplier.name, /LOTUS TECH COMPUTERS/i);
  assert.equal(invoice.supplier.gstin, "33BQUPP8499M1ZH");
  assert.equal(invoice.totals.subTotal, 30200);
  assert.equal(invoice.tax.rows[0].taxableValue, 30200);
  assert.equal(invoice.tax.rows[0].cgstAmount, 2718);
  assert.equal(invoice.tax.rows[0].sgstAmount, 2718);
  assert.equal(invoice.totals.taxAmount, 5436);
  assert.equal(invoice.totals.netAmount, 39096);
});

test("parses CA, Advocate, and Recruitment legal/consultancy bill layouts cleanly", () => {
  const caBill = parseInvoice(`
CA. K. Balachandran BSc FCA
Chartered Accountant
No. 075 BILL Date: 20-Aug-26
A B T Limited (MARUTI)
Race Course Road
Coimbatore
S.No Particulars Amount Rs.
1 Certificate issued for Deployment of funds as on 03.08.2026 - ARENA 1,500
Bank: State Bank of India. R.S. Puram
SB a/c: 20015588790
IFSC: SBIN0O003061
Total = BN 1.500
Rupees One thousand five hundred only
`);
  assert.equal(caBill.invoice.number, "075");
  assert.equal(caBill.invoice.dateIso, "2026-08-20");
  assert.equal(caBill.buyer.name, "A B T Limited (MARUTI)");
  assert.equal(caBill.totals.subTotal, 1500);
  assert.equal(caBill.totals.netAmount, 1500);
  assert.equal(caBill.bank.accountNumber, "20015588790");
  assert.equal(caBill.bank.ifsc, "SBIN0003061");
  assert.equal(caBill.lines.length, 1);

  const goviBill = parseInvoice(`
K. GOVI G ES
CHAMBER :
137, Addl. Law Chambers,
High Court, Chennai - 600 104.
To, 22.06.2026
ABT Maruti Limited,
355 A, Grand Southern Trunk Road,
Chennai - 600 016.
BILL
Application for certified copies - Rs.25,000/-
Our part, stamp papers for certified copy - Rs.2,000/-
Total Rs.27,000/-
(Rupees Twenty Seven Thousand only)
M/s.K.Govi Ganesan,
Advocate
`);
  assert.match(goviBill.supplier.name, /GOVI GANESAN/i);
  assert.equal(goviBill.buyer.name, "ABT Maruti Limited");
  assert.equal(goviBill.invoice.dateIso, "2026-06-22");
  assert.equal(goviBill.lines.length, 2);
  assert.equal(goviBill.totals.netAmount, 27000);

  const imfBill = parseInvoice(`
IMF CONSULTANTS
INVOICE
Invoice No Date
848 01.09.2026 ~
IMF CONSULTANTS GST 33AVHPAG6969N1Z3
ABT GST 33AABCA8398K1ZA
Bill To:
ABT Maruti
CANDIDATE NAME BILL VALUE DESIGNATION JOINING DATE CODE
M.Rahul 16,500.00 Service 17.06.2026 R3158
P.Gokul Parthiban 26,000.00 Sales 27.07.2026 G1414
Total 42,500.00
CGST 9% 3,825.00
SGST 9% 3,825.00
Submitted By: IMF Consultants.... Total Amount : 50,150/-
`);
  assert.equal(imfBill.supplier.gstin, "33AVHPA6969N1Z3");
  assert.equal(imfBill.invoice.number, "848");
  assert.equal(imfBill.invoice.dateIso, "2026-09-01");
  assert.equal(imfBill.lines.length, 2);
  assert.equal(imfBill.totals.subTotal, 42500);
  assert.equal(imfBill.totals.taxAmount, 7650);
  assert.equal(imfBill.totals.netAmount, 50150);

  const anandBill = parseInvoice(`
J.ANANDKUMAR
ADVOCATE Cell : 94431 57205
M.Ramesh,
Legal, ABT limited,
180 Race Course Road,
Coimbatore-641018
Sub: Bill for Appeal filing
Preparing Affidavit Rs. 2500/-
Preparing Grounds Rs. 2500/-
Other Stamps Rs. 1000/-
remaining amount Rs.37,666/-as early as possible.
A/C; 496033155
IFC: IDIBOOOHO040
INDIAN BANK,
High court branch
E-mail : jaklawoffice@gmail.com
`);
  assert.equal(anandBill.buyer.name, "Legal, ABT limited");
  assert.equal(anandBill.totals.subTotal, 37666);
  assert.equal(anandBill.totals.netAmount, 37666);
  assert.equal(anandBill.bank.accountNumber, "496033155");
  assert.equal(anandBill.bank.ifsc, "IDIB000H040");
  assert.equal(anandBill.supplier.email, "jaklawoffice@gmail.com");
});
