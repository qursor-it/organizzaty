// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { startTransition, useState } from "react";
import { useLongTask } from "./use-long-task";

afterEach(cleanup);

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function Harness({ tasks }: { tasks: Promise<void>[] }) {
  const [pending, run] = useLongTask();
  const [page, setPage] = useState("lista");
  return (
    <>
      <span data-testid="pending">{pending ? "si" : "no"}</span>
      <span data-testid="page">{page}</span>
      {tasks.map((task, i) => (
        <button key={i} onClick={() => run(() => task)}>
          {`avvia ${i}`}
        </button>
      ))}
      <button onClick={() => startTransition(() => setPage("dettaglio"))}>naviga</button>
    </>
  );
}

describe("useLongTask", () => {
  it("resta pending finché il task non finisce", async () => {
    const task = deferred();
    render(<Harness tasks={[task.promise]} />);

    fireEvent.click(screen.getByText("avvia 0"));
    expect(screen.getByTestId("pending").textContent).toBe("si");

    await act(async () => task.resolve());
    expect(screen.getByTestId("pending").textContent).toBe("no");
  });

  it("resta pending finché non finiscono tutti i task concorrenti", async () => {
    const a = deferred();
    const b = deferred();
    render(<Harness tasks={[a.promise, b.promise]} />);

    fireEvent.click(screen.getByText("avvia 0"));
    fireEvent.click(screen.getByText("avvia 1"));
    await act(async () => a.resolve());
    expect(screen.getByTestId("pending").textContent).toBe("si");

    await act(async () => b.resolve());
    expect(screen.getByTestId("pending").textContent).toBe("no");
  });

  it("esce da pending anche se il task fallisce", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const task = deferred();
    render(<Harness tasks={[task.promise]} />);

    fireEvent.click(screen.getByText("avvia 0"));
    await act(async () => task.reject(new Error("rete giu")));
    expect(screen.getByTestId("pending").textContent).toBe("no");
    consoleError.mockRestore();
  });

  it("non trattiene le transition avviate mentre il task è in corso (es. la navigazione)", async () => {
    const task = deferred();
    render(<Harness tasks={[task.promise]} />);

    fireEvent.click(screen.getByText("avvia 0"));
    await act(async () => {
      fireEvent.click(screen.getByText("naviga"));
    });
    expect(screen.getByTestId("page").textContent).toBe("dettaglio");

    await act(async () => task.resolve());
  });
});
