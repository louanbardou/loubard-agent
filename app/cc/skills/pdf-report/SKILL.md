---
name: pdf-report
description: Produire un PDF propre (rapport, CV, fiche, lettre) à partir de HTML ou Markdown. À utiliser dès que l'utilisateur demande un PDF ou un document imprimable.
---
1. Écris le contenu en HTML (ou Markdown) dans /workspace/tmp/ (jamais dans outputs/).
2. Convertis avec WeasyPrint : `python3 -c "import weasyprint; weasyprint.HTML('/workspace/tmp/doc.html').write_pdf('/workspace/outputs/NOM.pdf')"`.
3. CSS : `@page { size: A4; margin: 18mm }`, police lisible (11 pt), titres hiérarchisés, tableaux avec bordures fines.
4. Vérifie : `pdftoppm -png -r 60 /workspace/outputs/NOM.pdf /workspace/tmp/apercu` puis regarde l'aperçu (Read sur l'image) ou `pdftotext` ; corrige ce qui déborde ou manque.
5. Seul le PDF final reste dans outputs/ ; les aperçus PNG restent dans tmp/.
