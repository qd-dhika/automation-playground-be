import PDFDocument from 'pdfkit';
import type { getUserOrderById } from '../services/order.service';

type InvoiceOrder = Awaited<ReturnType<typeof getUserOrderById>>;

const SHIPPING_LABELS = { regular: 'Regular', express: 'Express', same_day: 'Same day' };
const PAYMENT_LABELS = { card: 'Card', bank_transfer: 'Bank transfer', cod: 'Cash on delivery' };
const MARGIN = 50;
const WIDTH = 495; // A4 width minus both margins

const money = (value: unknown) => `$${Number(value).toFixed(2)}`;

export function renderInvoice(order: InvoiceOrder): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Only the built-in Helvetica fonts, so no font files are needed on the server
    const doc = new PDFDocument({ size: 'A4', margin: MARGIN });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const line = (text: string) => doc.text(text, MARGIN, doc.y, { width: WIDTH });
    const row = (name: string, quantity: string, price: string, amount: string) => {
      if (doc.y + doc.heightOfString(name, { width: 260 }) > doc.page.height - MARGIN) doc.addPage();
      const y = doc.y;
      doc.text(quantity, 320, y, { width: 40, align: 'right' });
      doc.text(price, 370, y, { width: 80, align: 'right' });
      doc.text(amount, 460, y, { width: 85, align: 'right' });
      doc.text(name || ' ', MARGIN, y, { width: 260 }); // last and never empty, so doc.y ends below the row
      doc.moveDown(0.3);
    };

    doc.font('Helvetica-Bold').fontSize(20).text('ShopPlayground');
    doc.font('Helvetica').fontSize(10).text('Practice store invoice. No real payment was made.');
    doc.moveDown();
    line(`Order: ${order.id}`);
    line(`Date: ${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' }).format(order.createdAt)}`);
    line(`Status: ${order.status}`);
    line(`Ship to: ${order.shippingAddress}`);
    line(`Shipping: ${SHIPPING_LABELS[order.shippingMethod]}`);
    line(`Delivery date: ${order.deliveryDate ?? 'Not chosen'}`);
    line(`Payment: ${PAYMENT_LABELS[order.paymentMethod]}`);
    if (order.couponCode) line(`Coupon: ${order.couponCode}`);
    doc.moveDown();

    doc.font('Helvetica-Bold');
    row('Item', 'Qty', 'Price', 'Amount');
    doc.font('Helvetica');
    for (const item of order.items) {
      row(item.product.name, String(item.quantity), money(item.price), money(Number(item.price) * item.quantity));
    }
    doc.moveDown();
    row('', '', 'Subtotal', money(Number(order.total) - Number(order.shippingFee) + Number(order.discount)));
    if (Number(order.discount) > 0) row('', '', 'Discount', `-${money(order.discount)}`);
    row('', '', 'Shipping', money(order.shippingFee));
    doc.font('Helvetica-Bold');
    row('', '', 'Total', money(order.total));

    doc.end();
  });
}
