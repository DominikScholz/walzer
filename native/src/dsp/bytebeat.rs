//! Bytebeat: an integer expression in `t` evaluated once per step of an 8 kHz counter, its low
//! byte played as audio. Expressions use JavaScript's operators and number semantics
//! (bitwise operators on 32-bit integers), plus `sin`, `cos`, `tan`, `sqrt`, `abs`, `floor`,
//! `ceil`, `round`, `min`, `max`, `pow`, `PI` (with or without `Math.`).

#[derive(Clone, Copy, Debug, PartialEq)]
enum Node {
    Number(f64),
    T,
    Unary(char, u16),
    Binary(Op, u16, u16),
    Ternary(u16, u16, u16),
    Call(Func, u16, u16),
}
#[derive(Clone, Copy, Debug, PartialEq)]
enum Op {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    Pow,
    And,
    Or,
    Xor,
    Shl,
    Shr,
    UShr,
    Lt,
    Gt,
    Le,
    Ge,
    Eq,
    Ne,
    LogicAnd,
    LogicOr,
}
#[derive(Clone, Copy, Debug, PartialEq)]
enum Func {
    Sin,
    Cos,
    Tan,
    Sqrt,
    Abs,
    Floor,
    Ceil,
    Round,
    Min,
    Max,
    Pow,
}
/// A compiled expression.
#[derive(Clone, Debug, PartialEq)]
pub struct Program {
    nodes: Vec<Node>,
    root: u16,
}

struct Parser<'a> {
    text: &'a [u8],
    at: usize,
    nodes: Vec<Node>,
    depth: usize,
}
impl Parser<'_> {
    fn skip(&mut self) {
        while self.at < self.text.len() && self.text[self.at].is_ascii_whitespace() {
            self.at += 1;
        }
    }
    fn eat(&mut self, token: &str) -> bool {
        self.skip();
        if self.text[self.at..].starts_with(token.as_bytes()) {
            // `<` must not swallow the first character of `<<`, and so on.
            let next = self.text.get(self.at + token.len()).copied();
            let longer = match token {
                "<" => matches!(next, Some(b'<') | Some(b'=')),
                ">" => matches!(next, Some(b'>') | Some(b'=')),
                ">>" => next == Some(b'>'),
                "&" => next == Some(b'&'),
                "|" => next == Some(b'|'),
                "*" => next == Some(b'*'),
                "=" | "!" => next == Some(b'='),
                _ => false,
            };
            if !longer {
                self.at += token.len();
                return true;
            }
        }
        false
    }
    fn push(&mut self, node: Node) -> Result<u16, String> {
        if self.nodes.len() >= 512 {
            return Err("Bytebeat expression too long".into());
        }
        self.nodes.push(node);
        Ok((self.nodes.len() - 1) as u16)
    }
    fn expression(&mut self) -> Result<u16, String> {
        self.depth += 1;
        if self.depth > 64 {
            return Err("Bytebeat expression nested too deeply".into());
        }
        let condition = self.binary(0)?;
        let result = if self.eat("?") {
            let yes = self.expression()?;
            if !self.eat(":") {
                return Err("Expected : in bytebeat expression".into());
            }
            let no = self.expression()?;
            self.push(Node::Ternary(condition, yes, no))
        } else {
            Ok(condition)
        };
        self.depth -= 1;
        result
    }
    fn binary(&mut self, level: usize) -> Result<u16, String> {
        const LEVELS: [&[(&str, Op)]; 10] = [
            &[("||", Op::LogicOr)],
            &[("&&", Op::LogicAnd)],
            &[("|", Op::Or)],
            &[("^", Op::Xor)],
            &[("&", Op::And)],
            &[
                ("===", Op::Eq),
                ("!==", Op::Ne),
                ("==", Op::Eq),
                ("!=", Op::Ne),
            ],
            &[("<=", Op::Le), (">=", Op::Ge), ("<", Op::Lt), (">", Op::Gt)],
            &[(">>>", Op::UShr), ("<<", Op::Shl), (">>", Op::Shr)],
            &[("+", Op::Add), ("-", Op::Sub)],
            &[("*", Op::Mul), ("/", Op::Div), ("%", Op::Rem)],
        ];
        if level == LEVELS.len() {
            return self.power();
        }
        let mut left = self.binary(level + 1)?;
        'outer: loop {
            for (token, op) in LEVELS[level] {
                if self.eat(token) {
                    let right = self.binary(level + 1)?;
                    left = self.push(Node::Binary(*op, left, right))?;
                    continue 'outer;
                }
            }
            return Ok(left);
        }
    }
    fn power(&mut self) -> Result<u16, String> {
        let base = self.unary()?;
        if self.eat("**") {
            let exponent = self.power()?;
            return self.push(Node::Binary(Op::Pow, base, exponent));
        }
        Ok(base)
    }
    fn unary(&mut self) -> Result<u16, String> {
        for op in ['-', '+', '~', '!'] {
            if self.eat(&op.to_string()) {
                let value = self.unary()?;
                return self.push(Node::Unary(op, value));
            }
        }
        self.atom()
    }
    fn atom(&mut self) -> Result<u16, String> {
        self.skip();
        if self.eat("(") {
            let inner = self.expression()?;
            if !self.eat(")") {
                return Err("Expected ) in bytebeat expression".into());
            }
            return Ok(inner);
        }
        let start = self.at;
        let rest = &self.text[start..];
        if rest
            .first()
            .is_some_and(|c| c.is_ascii_digit() || *c == b'.')
        {
            if rest.starts_with(b"0x") || rest.starts_with(b"0X") {
                self.at += 2;
                while self.at < self.text.len() && self.text[self.at].is_ascii_hexdigit() {
                    self.at += 1;
                }
                let digits = std::str::from_utf8(&self.text[start + 2..self.at]).unwrap();
                let value = u64::from_str_radix(digits, 16).map_err(|e| e.to_string())?;
                return self.push(Node::Number(value as f64));
            }
            while self.at < self.text.len()
                && (self.text[self.at].is_ascii_digit() || self.text[self.at] == b'.')
            {
                self.at += 1;
            }
            let digits = std::str::from_utf8(&self.text[start..self.at]).unwrap();
            let value: f64 = digits.parse().map_err(|_| "Invalid bytebeat number")?;
            return self.push(Node::Number(value));
        }
        while self.at < self.text.len()
            && (self.text[self.at].is_ascii_alphanumeric()
                || self.text[self.at] == b'.'
                || self.text[self.at] == b'_')
        {
            self.at += 1;
        }
        let word = std::str::from_utf8(&self.text[start..self.at]).unwrap();
        let word = word.strip_prefix("Math.").unwrap_or(word);
        match word {
            "t" => self.push(Node::T),
            "PI" => self.push(Node::Number(std::f64::consts::PI)),
            "" => Err("Unexpected character in bytebeat expression".into()),
            name => {
                let func = match name {
                    "sin" => Func::Sin,
                    "cos" => Func::Cos,
                    "tan" => Func::Tan,
                    "sqrt" => Func::Sqrt,
                    "abs" => Func::Abs,
                    "floor" => Func::Floor,
                    "ceil" => Func::Ceil,
                    "round" => Func::Round,
                    "min" => Func::Min,
                    "max" => Func::Max,
                    "pow" => Func::Pow,
                    _ => return Err(format!("Unknown name {name} in bytebeat expression")),
                };
                if !self.eat("(") {
                    return Err("Expected ( after a bytebeat function".into());
                }
                let a = self.expression()?;
                let b = if self.eat(",") { self.expression()? } else { a };
                if !self.eat(")") {
                    return Err("Expected ) in bytebeat expression".into());
                }
                self.push(Node::Call(func, a, b))
            }
        }
    }
}
fn int32(x: f64) -> i32 {
    if x.is_finite() {
        (x.trunc().rem_euclid(4_294_967_296.0) as u64 as u32) as i32
    } else {
        0
    }
}
impl Program {
    pub fn compile(text: &str) -> Result<Self, String> {
        let mut parser = Parser {
            text: text.as_bytes(),
            at: 0,
            nodes: Vec::new(),
            depth: 0,
        };
        let root = parser.expression()?;
        parser.skip();
        if parser.at != parser.text.len() {
            return Err("Unexpected text after the bytebeat expression".into());
        }
        Ok(Self {
            nodes: parser.nodes,
            root,
        })
    }
    fn eval_node(&self, node: u16, t: f64) -> f64 {
        let truthy = |x: f64| x != 0.0 && !x.is_nan();
        match self.nodes[node as usize] {
            Node::Number(v) => v,
            Node::T => t,
            Node::Unary(op, a) => {
                let a = self.eval_node(a, t);
                match op {
                    '-' => -a,
                    '~' => !int32(a) as f64,
                    '!' => (!truthy(a)) as i32 as f64,
                    _ => a,
                }
            }
            Node::Ternary(c, a, b) => {
                if truthy(self.eval_node(c, t)) {
                    self.eval_node(a, t)
                } else {
                    self.eval_node(b, t)
                }
            }
            Node::Call(f, a, b) => {
                let x = self.eval_node(a, t);
                let y = if a == b { x } else { self.eval_node(b, t) };
                match f {
                    Func::Sin => x.sin(),
                    Func::Cos => x.cos(),
                    Func::Tan => x.tan(),
                    Func::Sqrt => x.sqrt(),
                    Func::Abs => x.abs(),
                    Func::Floor => x.floor(),
                    Func::Ceil => x.ceil(),
                    Func::Round => (x + 0.5).floor(),
                    Func::Min => x.min(y),
                    Func::Max => x.max(y),
                    Func::Pow => x.powf(y),
                }
            }
            Node::Binary(op, a, b) => {
                let x = self.eval_node(a, t);
                match op {
                    Op::LogicAnd => {
                        return if truthy(x) { self.eval_node(b, t) } else { x };
                    }
                    Op::LogicOr => {
                        return if truthy(x) { x } else { self.eval_node(b, t) };
                    }
                    _ => {}
                }
                let y = self.eval_node(b, t);
                let shift = int32(y) as u32 & 31;
                match op {
                    Op::Add => x + y,
                    Op::Sub => x - y,
                    Op::Mul => x * y,
                    Op::Div => x / y,
                    Op::Rem => x % y,
                    Op::Pow => x.powf(y),
                    Op::And => (int32(x) & int32(y)) as f64,
                    Op::Or => (int32(x) | int32(y)) as f64,
                    Op::Xor => (int32(x) ^ int32(y)) as f64,
                    Op::Shl => int32(x).wrapping_shl(shift) as f64,
                    Op::Shr => int32(x).wrapping_shr(shift) as f64,
                    Op::UShr => (int32(x) as u32).wrapping_shr(shift) as f64,
                    Op::Lt => (x < y) as i32 as f64,
                    Op::Gt => (x > y) as i32 as f64,
                    Op::Le => (x <= y) as i32 as f64,
                    Op::Ge => (x >= y) as i32 as f64,
                    Op::Eq => (x == y) as i32 as f64,
                    Op::Ne => (x != y) as i32 as f64,
                    Op::LogicAnd | Op::LogicOr => unreachable!(),
                }
            }
        }
    }
    /// The expression's value at counter `t`.
    pub fn eval(&self, t: f64) -> f64 {
        self.eval_node(self.root, t)
    }
    /// The audio sample for counter `t`: the low byte, centered.
    #[inline]
    pub fn sample(&self, t: f64) -> f32 {
        let byte = int32(self.eval(t)) & 255;
        (byte as f32 - 128.0) / 128.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn javascript_semantics() {
        let p = Program::compile("t*(t>>8|t>>9)&46&t>>8").unwrap();
        for t in [0.0, 1000.0, 77777.0] {
            let ti = t as i32;
            let expected = (ti.wrapping_mul((ti >> 8) | (ti >> 9))) & 46 & (ti >> 8);
            assert_eq!(p.eval(t), expected as f64);
        }
        assert_eq!(Program::compile("1+2*3").unwrap().eval(0.0), 7.0);
        assert_eq!(Program::compile("t<5?1:2").unwrap().eval(3.0), 1.0);
        assert_eq!(Program::compile("-1>>>28").unwrap().eval(0.0), 15.0);
        assert_eq!(Program::compile("2**3**2").unwrap().eval(0.0), 512.0);
        assert_eq!(Program::compile("Math.floor(t/3)").unwrap().eval(10.0), 3.0);
        assert!(Program::compile("t +").is_err());
        assert!(Program::compile("alert(1)").is_err());
        assert!(Program::compile(&"(".repeat(100)).is_err());
    }
}
