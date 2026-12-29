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
