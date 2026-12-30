# Five small scripts

A spreadsheet book has two sheets.

**Stock** — columns `item` (text), `price` (number), `quantity` (number), `total` (works itself out as price * quantity; never write to it). A handful of rows.
**Orders** — columns `item` (text), `quantity` (number), `day` (date). Empty.

Column names can be used in scripts. There are no heading rows to worry about.

1. **t1** — A button named `Discount`. Ask what percentage to take off, as a number. If the person closes the question, do nothing. Otherwise lower the price by that percentage for every item in Stock with a quantity above 10, then tell the person a sentence that includes how many prices changed.
2. **t2** — A button named `Reorder`. For every item in Stock with a quantity below 5, add a row to Orders with the item, a quantity of 20, and today's date. If there are none, tell the person: Nothing to order.
3. **t3** — A button named `New item` that opens a dialog with three fields: `item` (must be answered), `price` (a number, must be answered) and `quantity` (a number that starts at 1). Its buttons are Add and Cancel. A price above 100 must be refused inside the dialog with a sentence at that field. When Add is pressed, add the row to Stock.
4. **t4** — Runs by itself when someone changes a price in Stock. If the new price is below 0, tell the person a sentence about it and take the person's change back.
5. **t5** — A button named `Get prices`. Call the web service `shop.prices` and wait for its answer. The answer is a record: `ok` (yes or no), `message` (text, when it failed) and `data`. When ok, `data.prices` is a list of records with `item` and `price`; set the price of each item in Stock that is in that list. When it failed, tell the person the message.
