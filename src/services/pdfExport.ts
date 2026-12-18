import { jsPDF } from 'jspdf';
import type { Customer } from '../types/customer';
import { downloadDocumentBlob } from '../utils/documentShare';
import { htmlNotesToPlainText } from '../utils/notesFormatting';

function labelFor(key: string): string {
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function exportCustomerProfilePdf(customer: Customer): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 46;
  const maxWidth = pageWidth - margin * 2;
  let y = 54;

  const ensureSpace = (needed = 22) => {
    if (y > pageHeight - needed - 40) {
      doc.addPage();
      y = 54;
    }
  };

  const drawWrappedLine = (
    text: string,
    fontSize = 11,
    color: [number, number, number] = [38, 31, 55],
    bold = false,
    gap = 16
  ) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines = doc.splitTextToSize(text, maxWidth) as string[];
    for (const line of lines) {
      ensureSpace(gap);
      doc.text(line, margin, y);
      y += gap;
    }
  };

  const drawSection = (title: string) => {
    ensureSpace(60);
    y += 10;
    drawWrappedLine(title, 15, [112, 66, 193], true, 20);
    doc.setDrawColor(225, 216, 239);
    doc.setLineWidth(1);
    doc.line(margin, y - 10, pageWidth - margin, y - 10);
    y += 4;
  };

  const appendObject = (obj: Record<string, unknown>, prefix = '') => {
    for (const [key, value] of Object.entries(obj)) {
      const normalized = key.toLowerCase();
      if (
        normalized.includes('document') ||
        normalized.includes('fileuri') ||
        normalized === 'files' ||
        normalized === 'attachments' ||
        normalized.includes('scanuri') ||
        normalized.includes('documenturi')
      ) {
        continue;
      }
      if (value === null || value === undefined || value === '') continue;
      const label = prefix ? `${prefix} • ${labelFor(key)}` : labelFor(key);
      if (Array.isArray(value)) {
        value.forEach((child, idx) => {
          if (child && typeof child === 'object') {
            drawWrappedLine(`${label} – ${idx + 1}`, 12, [38, 31, 55], true, 18);
            appendObject(child as Record<string, unknown>);
          } else if (child !== null && child !== undefined) {
            drawWrappedLine(`${label}: ${String(child)}`);
          }
        });
      } else if (typeof value === 'object') {
        appendObject(value as Record<string, unknown>, label);
      } else {
        drawWrappedLine(`${label}: ${String(value)}`);
      }
    }
  };

  let details: Record<string, unknown> = {};
  try {
    details = JSON.parse(customer.applicationDetails || '{}');
  } catch {
    details = {};
  }
  if (customer.status !== 'Approved') {
    delete details.customerId;
    delete details.loanId;
  }

  drawWrappedLine('CUBE', 17, [15, 118, 110], true, 24);
  drawWrappedLine('COMPLETE CUSTOMER PROFILE', 12.5, [38, 31, 55], true, 22);

  drawSection('Customer Details');
  const displayTitle = typeof details.salutation === 'string' && details.salutation.trim()
    ? `${details.salutation.trim()} ${customer.name}`
    : customer.name;
  drawWrappedLine(`Name: ${displayTitle}`);
  drawWrappedLine(`Mobile: ${customer.mobile}`);
  if (typeof details.aadhaarNumber === 'string' && details.aadhaarNumber.trim()) {
    drawWrappedLine(`Aadhaar Card Number: ${details.aadhaarNumber.trim()}`);
  }
  if (typeof details.panNumber === 'string' && details.panNumber.trim()) {
    drawWrappedLine(`PAN Card Number: ${details.panNumber.trim()}`);
  }
  drawWrappedLine(`Current Address: ${customer.address || '—'}`);
  if (typeof details.propertyAddress === 'string' && details.propertyAddress.trim()) {
    drawWrappedLine(`Property Address: ${details.propertyAddress.trim()}`);
  }
  drawWrappedLine(`Loan Type: ${customer.loanType || '—'}`);
  drawWrappedLine(`Loan Amount: ${customer.loanAmount || '—'}`);
  if (
    customer.status === 'Approved' &&
    typeof details.approvedLoanAmount === 'string' &&
    details.approvedLoanAmount.trim()
  ) {
    drawWrappedLine(`Approved Loan Amount: Rs. ${details.approvedLoanAmount.trim()}`);
  }
  drawWrappedLine(`Status: ${customer.status}`);
  if (
    customer.status === 'Reject' &&
    typeof details.rejectionReason === 'string' &&
    details.rejectionReason.trim()
  ) {
    drawWrappedLine(`Rejection Reason: ${details.rejectionReason.trim()}`);
  }
  drawWrappedLine(
    `Created: ${new Date(customer.createdAt).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    })}`
  );

  drawSection('Applicant – Complete Details');
  appendObject(details);

  let coApplicants: Array<Record<string, unknown>> = [];
  try {
    coApplicants = JSON.parse(customer.coApplicantsJson || '[]');
  } catch {
    coApplicants = [];
  }
  coApplicants.forEach((co, index) => {
    const coName = typeof co.name === 'string' && co.name.trim() ? co.name : 'Details';
    drawSection(`Co-Applicant ${index + 1} – ${coName}`);
    appendObject(co);
  });

  drawSection('Notes');
  drawWrappedLine(htmlNotesToPlainText(customer.notes) || 'No notes added');

  const safeName = (customer.name || 'Customer').replace(/[^A-Za-z0-9_-]/g, '_');
  const pdfBlob = doc.output('blob');
  void downloadDocumentBlob(pdfBlob, `${safeName}-details.pdf`, 'application/pdf', {
    customerName: customer.name.trim() || 'Customer',
    category: 'Documents',
  });
}
