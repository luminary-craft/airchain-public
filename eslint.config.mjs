import globals from "globals";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import reactPlugin from "eslint-plugin-react";
import reactHooksPlugin from "eslint-plugin-react-hooks";
import prettierPlugin from "eslint-plugin-prettier";
import prettierConfig from "eslint-config-prettier";

export default [
    {
        files: ["src/**/*.{ts,tsx}"],
        languageOptions: {
            parser: tsParser,
            parserOptions: {
                ecmaVersion: "latest",
                sourceType: "module",
                ecmaFeatures: {
                    jsx: true,
                },
            },
            globals: {
                ...globals.browser,
                ...globals.node,
            },
        },
        plugins: {
            "@typescript-eslint": tseslint,
            react: reactPlugin,
            "react-hooks": reactHooksPlugin,
            prettier: prettierPlugin,
        },
        rules: {
            ...tseslint.configs.recommended.rules,
            ...reactPlugin.configs.recommended.rules,
            ...reactHooksPlugin.configs.recommended.rules,
            ...prettierConfig.rules,
            "prettier/prettier": "warn",
            "@typescript-eslint/no-explicit-any": "warn",
            "@typescript-eslint/no-unused-vars": [
                "warn",
                {
                    argsIgnorePattern: "^_",
                    varsIgnorePattern: "^_",
                },
            ],
            "react/react-in-jsx-scope": "off",
            "react/prop-types": "off",
            "no-console": "off",
            // WHY relaxed: by default this rule also flags apostrophes/quotes in
            // JSX prose, which are harmless. Only ">" and "}" indicate actually
            // broken JSX (an unclosed tag or expression).
            "react/no-unescaped-entities": ["error", { forbid: [">", "}"] }],
        },
        settings: {
            react: {
                version: "detect",
            },
        },
    },
    {
        ignores: ["dist", "out", "node_modules", "*.cjs", "*.config.js", "*.config.ts"],
    },
];
