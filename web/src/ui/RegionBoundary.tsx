// A render error in one region of a page shows a failure state in that region instead of a blank page. The rest of
// the page keeps working, and "Try again" renders the region anew.
import { Component, type ReactNode } from "react";
import { Button } from "./Button";
import { Failure } from "./states";

interface Props { name: string; children: ReactNode }

export class RegionBoundary extends Component<Props, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.warn(`[ballmark] ${this.props.name} could not be shown:`, error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Failure title={`${this.props.name} could not be shown`} compact>
        This part of the page hit an error. The rest of the page still works.{" "}
        <Button size="sm" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </Failure>
    );
  }
}
