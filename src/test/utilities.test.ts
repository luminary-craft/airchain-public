/**
 * Simple Utility Tests
 * 
 * Testing basic helper functions - these are "unit tests" in the truest sense.
 * They test ONE function in isolation.
 */
import { describe, it, expect } from "vitest";

describe("Utility Functions", () => {
    describe("Type Checking", () => {
        it("should identify strings correctly", () => {
            const value = "hello";
            expect(typeof value).toBe("string");
        });

        it("should identify numbers correctly", () => {
            const value = 42;
            expect(typeof value).toBe("number");
        });

        it("should identify booleans correctly", () => {
            const value = true;
            expect(typeof value).toBe("boolean");
        });
    });

    describe("Array Operations", () => {
        it("should filter arrays correctly", () => {
            const numbers = [1, 2, 3, 4, 5];
            const evens = numbers.filter((n) => n % 2 === 0);

            expect(evens).toEqual([2, 4]);
        });

        it("should map arrays correctly", () => {
            const numbers = [1, 2, 3];
            const doubled = numbers.map((n) => n * 2);

            expect(doubled).toEqual([2, 4, 6]);
        });

        it("should reduce arrays correctly", () => {
            const numbers = [1, 2, 3, 4];
            const sum = numbers.reduce((acc, n) => acc + n, 0);

            expect(sum).toBe(10);
        });
    });

    describe("String Operations", () => {
        it("should concatenate strings", () => {
            const first = "Hello";
            const last = "World";
            const combined = `${first} ${last}`;

            expect(combined).toBe("Hello World");
        });

        it("should convert to uppercase", () => {
            const text = "hello";
            expect(text.toUpperCase()).toBe("HELLO");
        });

        it("should trim whitespace", () => {
            const text = "  hello  ";
            expect(text.trim()).toBe("hello");
        });
    });

    describe("Object Operations", () => {
        it("should merge objects", () => {
            const obj1 = { a: 1 };
            const obj2 = { b: 2 };
            const merged = { ...obj1, ...obj2 };

            expect(merged).toEqual({ a: 1, b: 2 });
        });

        it("should destructure objects", () => {
            const user = { name: "Alice", age: 30 };
            const { name, age } = user;

            expect(name).toBe("Alice");
            expect(age).toBe(30);
        });
    });

    describe("Date Operations", () => {
        it("should create ISO strings", () => {
            const date = new Date("2026-01-21T00:00:00.000Z");
            const iso = date.toISOString();

            expect(iso).toContain("2026-01-21");
        });

        it("should parse ISO strings", () => {
            const iso = "2026-01-21T12:00:00.000Z";
            const date = new Date(iso);

            expect(date.getUTCHours()).toBe(12);
        });
    });
});
