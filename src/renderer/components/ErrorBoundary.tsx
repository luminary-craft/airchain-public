/**
 * Error Boundary Component
 * 
 * This is like a safety net for your React app. If any component crashes,
 * this catches the error and shows a friendly message instead of a white screen.
 * 
 * How it works:
 * 1. Wraps your entire app
 * 2. Catches any errors that happen in child components
 * 3. Shows a nice error UI with a "Reload" button
 * 4. Logs the error for debugging
 */

import React, { Component, ReactNode } from "react";

interface Props {
    children: ReactNode;
}

interface State {
    hasError: boolean;
    error: Error | null;
    errorInfo: React.ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
    constructor(props: Props) {
        super(props);
        this.state = {
            hasError: false,
            error: null,
            errorInfo: null,
        };
    }

    /**
     * This method is called when an error is caught.
     * It updates the state to show the error UI.
     */
    static getDerivedStateFromError(error: Error): Partial<State> {
        return { hasError: true, error };
    }

    /**
     * This method is called after an error is caught.
     * It logs the error details for debugging.
     */
    componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
        // Log to console in development
        console.error("React Error Boundary caught an error:");
        console.error("Error:", error);
        console.error("Component Stack:", errorInfo.componentStack);

        // Save error info to state
        this.setState({
            error,
            errorInfo,
        });

        // TODO: Send error to logging service in production
        // (e.g., Sentry, LogRocket, etc.)
    }

    /**
     * Reloads the entire app when user clicks the button.
     */
    handleReload = (): void => {
        // Reset error state
        this.setState({
            hasError: false,
            error: null,
            errorInfo: null,
        });

        // Optionally reload the window
        // window.location.reload();
    };

    render(): ReactNode {
        if (this.state.hasError) {
            // Error UI - shown instead of the crashed component
            return (
                <div
                    style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        height: "100vh",
                        padding: "2rem",
                        backgroundColor: "var(--bg-primary, #17181a)",
                        color: "var(--ink-dark, #c3c5c9)",
                        fontFamily: "system-ui, -apple-system, sans-serif",
                    }}
                >
                    {/* Error Icon */}
                    <div
                        style={{
                            fontSize: "4rem",
                            marginBottom: "1rem",
                        }}
                    >
                        !
                    </div>

                    {/* Error Message */}
                    <h1
                        style={{
                            fontSize: "2rem",
                            fontWeight: 600,
                            marginBottom: "0.5rem",
                            color: "var(--ink-darkest, #e7e8ea)",
                        }}
                    >
                        Oops! Something went wrong
                    </h1>

                    <p
                        style={{
                            fontSize: "1rem",
                            maxWidth: "600px",
                            textAlign: "center",
                            marginBottom: "2rem",
                            opacity: 0.8,
                        }}
                    >
                        The application encountered an unexpected error. Don't worry - your data is safe. Try
                        reloading to continue.
                    </p>

                    {/* Reload Button */}
                    <button
                        onClick={this.handleReload}
                        style={{
                            padding: "0.75rem 2rem",
                            fontSize: "1rem",
                            fontWeight: 600,
                            backgroundColor: "var(--ink-darkest, #e7e8ea)",
                            color: "white",
                            border: "none",
                            borderRadius: "0.5rem",
                            cursor: "pointer",
                            transition: "all 0.2s",
                        }}
                        onMouseEnter={(e) => {
                            e.currentTarget.style.backgroundColor = "var(--ink-dark, #c3c5c9)";
                        }}
                        onMouseLeave={(e) => {
                            e.currentTarget.style.backgroundColor = "var(--ink-darkest, #e7e8ea)";
                        }}
                    >
                        Reload Application
                    </button>

                    {/* Error Details (for debugging) */}
                    {this.state.error && (
                        <details
                            style={{
                                marginTop: "2rem",
                                padding: "1rem",
                                backgroundColor: "rgba(0,0,0,0.2)",
                                borderRadius: "0.5rem",
                                maxWidth: "800px",
                                width: "100%",
                            }}
                        >
                            <summary
                                style={{
                                    cursor: "pointer",
                                    fontWeight: 600,
                                    marginBottom: "0.5rem",
                                }}
                            >
                                Technical Details (for developers)
                            </summary>
                            <pre
                                style={{
                                    fontSize: "0.875rem",
                                    overflow: "auto",
                                    padding: "1rem",
                                    backgroundColor: "rgba(0,0,0,0.3)",
                                    borderRadius: "0.25rem",
                                    marginTop: "0.5rem",
                                }}
                            >
                                <strong>Error:</strong> {this.state.error.toString()}
                                {"\n\n"}
                                <strong>Stack:</strong>
                                {"\n"}
                                {this.state.error.stack}
                                {this.state.errorInfo && (
                                    <>
                                        {"\n\n"}
                                        <strong>Component Stack:</strong>
                                        {"\n"}
                                        {this.state.errorInfo.componentStack}
                                    </>
                                )}
                            </pre>
                        </details>
                    )}
                </div>
            );
        }

        // No error - render children normally
        return this.props.children;
    }
}
