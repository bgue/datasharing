//! Steps with their inputs numbered, and what can be known before writing any code.
use super::{Frame, Input, Source, EMPTY};
use crate::c1::{ProblemCode, Value};
use crate::ir::{Axis, How, Step, Steps};

pub type Nodes = Vec<Node>;
#[derive(Debug)]
pub enum Node {
    In(usize),
    Num(usize), YesNo(usize), Text(usize), Date(usize), ToDate(usize), Neg(usize), IsProblem(usize), Not(usize),
    Math(Math, usize, usize),
    Join(usize, usize),
    Cmp(How, usize, usize),
    Pick { test: usize, yes: Nodes, no: Nodes },
    Catch { attempt: Nodes, other: Nodes, only_none: bool },
    Lib { func: u16, args: Vec<usize>, only: Option<usize> },
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Math { Add, Sub, Mul, Div, Pow }

pub struct Lowered { pub nodes: Nodes, pub inputs: Vec<Input>, /** Slots a library call needs, the answer included. */ pub slots: usize, pub steps: usize }
impl Lowered {
    pub fn frame(&self) -> Frame { let strings = 16 + 8 * self.inputs.len() as u32; Frame { strings, bytes: strings + 8 + 16 * self.slots as u32 } }
}
pub fn lower(steps: &Steps) -> Lowered {
    // The compare helper needs most: three inputs and an answer.
    let mut l = Lowered { nodes: vec![], inputs: vec![], slots: 4, steps: 0 };
    l.nodes = l.list(steps);
    l
}

impl Lowered {
    fn input(&mut self, source: Source, fixed: bool) -> Node {
        // Constants aren't shared: whether two are equal must not change the shape.
        let known = if matches!(source, Source::Const(_)) { None } else { self.inputs.iter().position(|i| i.source == source) };
        Node::In(known.unwrap_or_else(|| { self.inputs.push(Input { source, fixed }); self.inputs.len() - 1 }))
    }
    fn list(&mut self, steps: &Steps) -> Nodes {
        self.steps += steps.len();
        // Joining turns its inputs into text itself, so a conversion before it would only cost a call.
        let bare = |mut a: usize| { while let Some(Step::Text(x)) = steps.get(a) { a = *x } a };
        steps.iter().map(|s| match s {
            Step::Const(v) => self.input(Source::Const(v.clone()), true),
            Step::Cell(c) => self.input(Source::Cell(*c), matches!(c.row, Axis::At(_))),
            Step::Row { col } => self.input(Source::Row { col: *col }, false),
            Step::Area(..) | Step::Column { .. } | Step::Each { .. } => self.input(Source::List(s.clone()), true),
            Step::Num(a) => Node::Num(*a),
            Step::YesNo(a) => Node::YesNo(*a),
            Step::Text(a) => Node::Text(*a),
            Step::Date(a) => Node::Date(*a),
            Step::ToDate(a) => Node::ToDate(*a),
            Step::Neg(a) => Node::Neg(*a),
            Step::Not(a) => Node::Not(*a),
            Step::IsProblem(a) => Node::IsProblem(*a),
            Step::Add(a, b) => Node::Math(Math::Add, *a, *b),
            Step::Sub(a, b) => Node::Math(Math::Sub, *a, *b),
            Step::Mul(a, b) => Node::Math(Math::Mul, *a, *b),
            Step::Div(a, b) => Node::Math(Math::Div, *a, *b),
            Step::Pow(a, b) => Node::Math(Math::Pow, *a, *b),
            Step::Join(a, b) => Node::Join(bare(*a), bare(*b)),
            Step::Cmp(how, a, b) => Node::Cmp(*how, *a, *b),
            Step::Pick { test, yes, no } => { let yes = self.list(yes); Node::Pick { test: *test, yes, no: self.list(no) } }
            Step::Catch { attempt, other, only_none } => { let attempt = self.list(attempt); Node::Catch { attempt, other: self.list(other), only_none: *only_none } }
            Step::Lib { func, args, only } => {
                self.slots = self.slots.max(args.len() + 2);
                Node::Lib { func: *func, args: args.clone(), only: *only }
            }
        }).collect()
    }
}

impl Node {
    fn uses(&self, f: &mut dyn FnMut(usize)) {
        match self {
            Node::In(_) | Node::Catch { .. } => {}
            Node::Num(a) | Node::YesNo(a) | Node::Text(a) | Node::Date(a) | Node::ToDate(a) | Node::Neg(a) | Node::IsProblem(a) | Node::Not(a) => f(*a),
            Node::Math(_, a, b) | Node::Join(a, b) | Node::Cmp(_, a, b) => { f(*a); f(*b) }
            Node::Pick { test, .. } => f(*test),
            Node::Lib { args, only, .. } => args.iter().chain(only).filter(|&&a| a != EMPTY).for_each(|&a| f(a)),
        }
    }
}
/// Which nodes the last one needs.
pub fn live(nodes: &Nodes) -> Vec<bool> {
    let mut live = vec![false; nodes.len()];
    if let Some(last) = live.last_mut() { *last = true }
    for i in (0..nodes.len()).rev() { if live[i] { nodes[i].uses(&mut |a| live[a] = true) } }
    live
}
/// Marks the inputs that are used as numbers, or compared with what may be one. `last`: the answer itself is.
pub fn numeric(nodes: &Nodes, last: bool, inputs: &[Input], marks: &mut [bool]) {
    let live = live(nodes);
    let mut want = vec![false; nodes.len()];
    if let Some(w) = want.last_mut() { *w = last }
    let texty = |a: usize| match &nodes[a] {
        Node::In(j) => matches!(inputs[*j].source, Source::Const(Value::Text { .. })),
        n => matches!(n, Node::Text(_) | Node::Join(..)),
    };
    for i in (0..nodes.len()).rev() {
        if !live[i] { continue }
        match &nodes[i] {
            Node::In(j) => marks[*j] |= want[i],
            Node::Num(a) | Node::ToDate(a) | Node::Neg(a) => want[*a] = true,
            Node::Math(_, a, b) => { want[*a] = true; want[*b] = true }
            Node::Cmp(how, a, b) if *how != How::Contains => { want[*a] |= !texty(*b); want[*b] |= !texty(*a) }
            Node::Pick { yes, no, .. } => { numeric(yes, want[i], inputs, marks); numeric(no, want[i], inputs, marks) }
            Node::Catch { attempt, other, .. } => { numeric(attempt, want[i], inputs, marks); numeric(other, want[i], inputs, marks) }
            _ => {}
        }
    }
}

/// The steps with one fixed value of the same type in place of each constant.
pub fn without_constants(steps: &Steps) -> Steps {
    steps.iter().map(|s| match s {
        Step::Const(v) => Step::Const(match v {
            Value::Blank {} => Value::Blank {},
            Value::Number { .. } => Value::Number { v: 0.0 },
            Value::Text { .. } => Value::Text { v: String::new() },
            Value::Bool { .. } => Value::Bool { v: false },
            Value::Date { .. } => Value::Date { v: 0.0 },
            Value::Problem { .. } => Value::Problem { code: ProblemCode::Div0, from: None, parts: None },
            Value::Waiting {} => Value::Waiting {},
            Value::List { .. } => Value::List { rows: 0, cols: 0, v: vec![] },
        }),
        Step::Pick { test, yes, no } => Step::Pick { test: *test, yes: without_constants(yes), no: without_constants(no) },
        Step::Catch { attempt, other, only_none } => Step::Catch { attempt: without_constants(attempt), other: without_constants(other), only_none: *only_none },
        s => s.clone(),
    }).collect()
}
