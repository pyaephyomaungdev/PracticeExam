import { describe, it, expect } from 'vitest';
import {
  evaluateExpression,
  tryEvaluateExpression,
  isValidExpressionSyntax,
  expressionVariables,
  FormulaError
} from './safeMath';

describe('safeMath expression evaluator', () => {
  describe('basic arithmetic and precedence', () => {
    it('evaluates addition, subtraction, multiplication, and division', () => {
      expect(evaluateExpression('2 + 3 * 4')).toBe(14);
      expect(evaluateExpression('(2 + 3) * 4')).toBe(20);
      expect(evaluateExpression('10 / 4')).toBe(2.5);
      expect(evaluateExpression('17 % 5')).toBe(2);
    });

    it('handles exponentiation and right-associativity', () => {
      expect(evaluateExpression('2 ^ 3')).toBe(8);
      expect(evaluateExpression('2 ** 3')).toBe(8);
      // Right-associative: 2 ^ (3 ^ 2) = 2 ^ 9 = 512
      expect(evaluateExpression('2 ^ 3 ^ 2')).toBe(512);
    });

    it('evaluates unary minus with proper mathematical precedence', () => {
      // In standard math / CAS, -2^2 is -(2^2) = -4
      expect(evaluateExpression('-2 ^ 2')).toBe(-4);
      expect(evaluateExpression('(-2) ^ 2')).toBe(4);
      expect(evaluateExpression('-(3 + 2)')).toBe(-5);
      expect(evaluateExpression('--5')).toBe(5);
    });

    it('parses scientific notation in expressions', () => {
      expect(evaluateExpression('1.5e-3')).toBe(0.0015);
      expect(evaluateExpression('2e3 + 5')).toBe(2005);
      expect(evaluateExpression('.5 * 4')).toBe(2);
    });
  });

  describe('unicode operators and normalizations', () => {
    it('normalizes unicode minus, multiplication, division, and pi symbols', () => {
      expect(evaluateExpression('10 − 4')).toBe(6); // unicode minus U+2212
      expect(evaluateExpression('3 × 4')).toBe(12);
      expect(evaluateExpression('6 · 7')).toBe(42);
      expect(evaluateExpression('20 ÷ 4')).toBe(5);
      expect(evaluateExpression('2 * π')).toBeCloseTo(2 * Math.PI, 6);
    });

    it('strips LaTeX dollar signs and tolerates Math. prefixes from AI outputs', () => {
      expect(evaluateExpression('$2 + 5$')).toBe(7);
      expect(evaluateExpression('$$10 * 3$$')).toBe(30);
      expect(evaluateExpression('Math.sqrt(16)')).toBe(4);
      expect(evaluateExpression('Math.min(10, 4)')).toBe(4);
    });

    it('supports implicit multiplication, Mustache placeholders, LHS equations, and LaTeX fractions/roots', () => {
      expect(evaluateExpression('2a + 3b', { a: 4, b: 5 })).toBe(23);
      expect(evaluateExpression('a(x - h)^2 + k', { a: 2, x: 5, h: 3, k: 1 })).toBe(9);
      expect(evaluateExpression('(a + b)(a - b)', { a: 5, b: 3 })).toBe(16);
      expect(evaluateExpression('{{m}} * {{a}}', { m: 6, a: 7 })).toBe(42);
      expect(evaluateExpression('f(x) = 3x^2 - 2x + 1', { x: 2 })).toBe(9);
      expect(evaluateExpression('\\frac{a + b}{c}', { a: 7, b: 5, c: 3 })).toBe(4);
      expect(evaluateExpression('\\sqrt{a^{2} + b^{2}}', { a: 3, b: 4 })).toBe(5);
    });
  });

  describe('math functions and constants', () => {
    it('evaluates built-in functions', () => {
      expect(evaluateExpression('sqrt(25)')).toBe(5);
      expect(evaluateExpression('cbrt(27)')).toBe(3);
      expect(evaluateExpression('abs(-42)')).toBe(42);
      expect(evaluateExpression('sin(0)')).toBe(0);
      expect(evaluateExpression('cos(0)')).toBe(1);
      expect(evaluateExpression('min(8, 3, 12, 1)')).toBe(1);
      expect(evaluateExpression('max(8, 3, 12, 1)')).toBe(12);
      expect(evaluateExpression('hypot(3, 4)')).toBe(5);
      expect(evaluateExpression('log(E)')).toBe(1);
      expect(evaluateExpression('ln(E)')).toBe(1);
      expect(evaluateExpression('log10(1000)')).toBe(3);
      expect(evaluateExpression('round(4.6)')).toBe(5);
      expect(evaluateExpression('floor(4.9)')).toBe(4);
      expect(evaluateExpression('ceil(4.1)')).toBe(5);
    });

    it('evaluates mathematical constants', () => {
      expect(evaluateExpression('PI')).toBe(Math.PI);
      expect(evaluateExpression('pi')).toBe(Math.PI);
      expect(evaluateExpression('E')).toBe(Math.E);
    });
  });

  describe('parametric variables', () => {
    it('evaluates complex physics and engineering formulas with variable maps', () => {
      const formula = 'x0 + v0 * t + 0.5 * a * t^2';
      const vars = { x0: 10, v0: 20, a: -9.8, t: 2 };
      // 10 + 20*2 + 0.5 * (-9.8) * 4 = 10 + 40 - 19.6 = 30.4
      expect(evaluateExpression(formula, vars)).toBeCloseTo(30.4, 5);
    });

    it('throws FormulaError when an undeclared variable is used', () => {
      expect(() => evaluateExpression('x + y', { x: 5 })).toThrow(FormulaError);
    });
  });

  describe('tryEvaluateExpression and isValidExpressionSyntax', () => {
    it('returns null instead of throwing on syntax errors or invalid operations', () => {
      expect(tryEvaluateExpression('3 +* 4')).toBeNull();
      expect(tryEvaluateExpression('unknown_var * 2')).toBeNull();
      expect(tryEvaluateExpression('(')).toBeNull();
      expect(tryEvaluateExpression('sqrt(-1)')).toBeNull(); // NaN is not finite
      expect(tryEvaluateExpression('5 / 0')).toBeNull(); // Infinity is not finite
    });

    it('validates syntax correctly without evaluating variables', () => {
      expect(isValidExpressionSyntax('x^2 + 2*x + 1')).toBe(true);
      expect(isValidExpressionSyntax('sin(theta) / cos(theta)')).toBe(true);
      expect(isValidExpressionSyntax('3 ++')).toBe(false);
      expect(isValidExpressionSyntax('((4 + 5)')).toBe(false);
    });
  });

  describe('expressionVariables extraction', () => {
    it('extracts all variable names excluding functions and constants', () => {
      const vars = expressionVariables('sqrt(x^2 + y^2) + sin(theta) * PI');
      expect(vars.sort()).toEqual(['theta', 'x', 'y']);
    });
  });

  describe('sandbox security', () => {
    it('rejects code injection and prototype poisoning attempts', () => {
      expect(isValidExpressionSyntax('window.alert(1)')).toBe(false);
      expect(isValidExpressionSyntax('process.exit()')).toBe(false);
      expect(isValidExpressionSyntax('constructor.prototype')).toBe(false);
      expect(isValidExpressionSyntax('eval("2+2")')).toBe(false);
      expect(isValidExpressionSyntax('function() { return 1; }()')).toBe(false);
    });
  });
});
