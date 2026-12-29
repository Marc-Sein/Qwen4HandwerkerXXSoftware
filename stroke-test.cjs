const PDFKit = require("pdfkit");
const fs = require("fs");
const doc = new PDFKit({ margin: 0 });
doc.pipe(fs.createWriteStream("K:/ki/workspace/stroke-test.pdf"));
doc.moveTo(100, 100).lineTo(200, 100).lineTo(200, 200).closePath();
doc.fillColor("#FFFFFF").strokeColor("#111111").lineWidth(1);
doc.fill();
doc.stroke();
doc.end();
