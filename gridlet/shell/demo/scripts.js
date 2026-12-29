// Two scripts for the lemonade stand.
export const PRICES = `# Asks how much, and changes every price.
on click of [Change prices]
  ask "How much should be added to every price?" as number start 0.25 into more
  if isblank(more) then
    stop
  end
  repeat for each row in Stall
    set row.price to row.price + more
  end
  tell "Everything now costs " & text(more, "0.00") & " more." quietly
end
`;
export const ORDER = `# What an order costs. More than 10 of something is cheaper.
to cost(price, many)
  if many > 10 then
    give price * many * 0.9
  end
  give price * many
end

on click of [Big order]
  ask "What would they like?" from Stall.item into what
  if isblank(what) then
    stop
  end
  ask "How many?" as number start 12 into many
  set total to 0
  repeat for each row in Stall
    if row.item is what then
      set total to cost(row.price, many)
    end
  end
  tell many & " " & what & " cost " & text(total, "0.00") & "."
end
`;
export const ASK = `# Asks a web service for today's prices. The one here is pretend.
on click of [Ask the shop]
  call shop.prices with day: today() into answer
  if answer.ok then
    repeat for each new in answer.data.prices
      repeat for each row in Stall
        if row.item is new.item then
          set row.price to new.price
        end
      end
    end
    tell "Got prices for " & howmany(answer.data.prices) & " things." quietly
  else
    tell "That didn't work. " & answer.message
  end
end
`;
export const TIDY = `# Takes out what has nearly run out, and puts the cheapest first.
on click of [Tidy up]
  ask "Take out everything with fewer than how many?" as number start 10 into least
  if isblank(least) then
    stop
  end
  set gone to list()
  repeat for each row in Stall
    if row.quantity < least then
      add row.item to gone
      delete row
    end
  end
  sort Stall by price
  if howmany(gone) = 0 then
    tell "Nothing to take out. Cheapest first now."
  else
    tell "Taken out: " & join(gone, ", ") & ". Undo brings it back."
  end
end
`;

export const GUARD = `# Starts by itself when a price is changed, and takes back what can't be right.
on change of Stall.price
  if row.price > 20 then
    tell row.price & " for " & row.item & "? Nobody will pay that. It stays as it was."
    undo
  end
end
`;

export const NEW = `# A dialog asks several things at once.
dialog [New order]
  title "New on the stand"
  field item "What is it?" needed
  field price "What does it cost?" as number start 1.50 needed
  field quantity "How many do you have?" as number start 10
  field special "Is there an offer?" as yes no
  field off "How much off?" from list("10%", "20%", "50%") needed when dialog.special
  text "Before any offer, all of them come to " & text(dialog.price * dialog.quantity, "0.00")
  buttons "Add it", "Cancel"

  on check
    if dialog.price > 20 then
      mark dialog.price with "Nobody will pay that. 20 is the most."
    end
  end
end

on click of [Add something]
  open [New order] into answer
  if answer.button is "Add it" then
    set price to answer.price
    if answer.off is "10%" then
      set price to price * 0.9
    else if answer.off is "20%" then
      set price to price * 0.8
    else if answer.off is "50%" then
      set price to price * 0.5
    end
    insert row in Stall with item: answer.item, price: price, quantity: answer.quantity
    tell answer.item & " is on the stand." quietly
  end
end
`;
