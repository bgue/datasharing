// The scripts in the quote (quote.html). The steps themselves are in the sheet Steps.
export const STEPS = `# What may happen next is in the sheet Steps. This only follows it.
to allowed()
  set found to list()
  repeat for each s in Steps
    if s.from is Quote!b1 and s.who is Quote!c1 then
      add s.action to found
    end
  end
  give found
end

dialog [Next step]
  title "Quote " & Quote!a1 & " is " & Quote!b1
  field action "What happens now?" from allowed() needed
  field comment "Why? This is kept in the history" as long text needed
  buttons "Go on", "Cancel"
end

on click of [Next step]
  if howmany(allowed()) = 0 then
    tell "There is nothing " & Quote!c1 & " can do while the quote is " & Quote!b1 & "."
    stop
  end
  open [Next step] into answer
  if answer.button is not "Go on" then
    stop
  end
  set before to Quote!b1
  set after to ""
  repeat for each s in Steps
    if s.from is before and s.who is Quote!c1 and s.action is answer.action then
      set after to s.to
    end
  end
  set Quote!b1 to after
  set step to howmany(History.step) + 1
  insert row in History with step: step, from: before, to: after, author: Quote!c1, comment: answer.comment, when: now()
  if after is "sent" then
    submit Lines to quotes.lines
  end
  repeat for each h in History
    if h.step = step then
      submit h to quotes.steps
    end
  end
end
`;
export const GUARD = `# A quote that isn't a draft stays as it is, and so does the history.
to stay()
  if Quote!b1 is not "draft" then
    tell "This quote is " & Quote!b1 & ", so it can't be changed."
    give yes
  end
  give no
end

on change of Lines!b:d
  if stay() then
    undo
  end
end

on change of Quote.state
  tell "Use Next step to change this."
  undo
end

on change of History!a:g
  tell "The history can't be changed. Add a new step instead."
  undo
end
`;
/** What was asked of an AI, and what it wrote. It had seen only the grammar (LANGUAGE.md section 5) and the names of the columns. */
export const ASKED = 'Add a Discount button that takes a percentage off every price, rounded to cents. It should only work while the quote is a draft, and never take off more than 30%.';
export const DISCOUNT = `dialog AskDiscount
  title "Discount"
  field percent "Percentage off every price (up to 30)" as number needed
  buttons "Apply", "Cancel"
  on check
    if dialog.percent <= 0 or dialog.percent > 30 then
      mark dialog.percent with "Enter a percentage above 0 and no more than 30."
    end
  end
end

on click of Discount
  if Quote!b1 is not "draft" then
    tell "A discount can only be applied while the quote is a draft."
    stop
  end
  open AskDiscount into answer
  if answer.button is "Apply" then
    # The state may have changed while the dialog was open
    if Quote!b1 is not "draft" then
      tell "The quote is no longer a draft, so no discount was applied."
      stop
    end
    repeat for each row in Lines
      if not isblank(row.price) then
        set row.price to round(row.price * (1 - answer.percent / 100), 2)
      end
    end
  end
end
`;
