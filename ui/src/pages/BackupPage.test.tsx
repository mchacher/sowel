import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, userEvent, waitFor } from "../test-utils";
import i18n from "../i18n";
import { importBackup, listLocalBackups, restoreLocalBackup, type RestoreStatus } from "../api";
import { useWebSocket } from "../store/useWebSocket";
import { BackupPage } from "./BackupPage";

vi.mock("../api", async (orig) => ({
  ...(await orig<typeof import("../api")>()),
  listLocalBackups: vi.fn(),
  restoreLocalBackup: vi.fn(),
  importBackup: vi.fn(),
}));

const accepted = (restarting: boolean) => ({
  success: true,
  restartRequired: true,
  restarting,
  filesSkipped: 0,
  columnsSkipped: [],
});

function serverHas(restore: Partial<RestoreStatus> = {}) {
  vi.mocked(listLocalBackups).mockResolvedValue({
    backups: [{ filename: "b1.zip", size: 1000, createdAt: "2026-12-01T10:00:00Z" }],
    restore: { pending: null, last: null, ...restore },
  });
}

async function restoreB1() {
  await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
  await userEvent.click(screen.getAllByRole("button", { name: "Restore" }).at(-1)!);
}

async function chooseFile(container: HTMLElement) {
  await screen.findByText("b1.zip");
  await userEvent.upload(
    container.querySelector<HTMLInputElement>("input[type=file]")!,
    new File(["zip"], "house.zip", { type: "application/zip" }),
  );
}

// #1703: the page reloaded after a restore, and the restart it needed was left
// unsaid.
describe("BackupPage", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en");
    vi.mocked(restoreLocalBackup).mockReset();
    vi.mocked(importBackup).mockReset();
    useWebSocket.setState({ restoreInProgress: false });
    serverHas();
  });

  it("waits for Sowel when it restarts by itself", async () => {
    vi.mocked(restoreLocalBackup).mockResolvedValue(accepted(true));
    render(<BackupPage />);
    await restoreB1();
    await waitFor(() => expect(useWebSocket.getState().restoreInProgress).toBe(true));
    expect(restoreLocalBackup).toHaveBeenCalledWith("b1.zip");
  });

  it("asks for the restart when Sowel cannot do it", async () => {
    vi.mocked(importBackup).mockResolvedValue(accepted(false));
    const { container } = render(<BackupPage />);
    await chooseFile(container);
    serverHas({ pending: { stagedAt: "2026-12-29T10:00:00Z" } });
    await userEvent.click(screen.getAllByRole("button", { name: "Restore" }).at(-1)!);
    expect(await screen.findByText(/Restart Sowel within 24 hours/)).toBeTruthy();
    expect(useWebSocket.getState().restoreInProgress).toBe(false);
  });

  // #1712: choosing a file started the restore at once.
  it("sends a chosen file only once confirmed, and names it", async () => {
    vi.mocked(importBackup).mockResolvedValue(accepted(true));
    const { container } = render(<BackupPage />);
    await chooseFile(container);
    expect(screen.getByText(/contents of house\.zip/)).toBeTruthy();
    expect(importBackup).not.toHaveBeenCalled();
    await userEvent.click(screen.getAllByRole("button", { name: "Restore" }).at(-1)!);
    await waitFor(() => expect(useWebSocket.getState().restoreInProgress).toBe(true));
    expect(vi.mocked(importBackup).mock.calls[0][0].name).toBe("house.zip");
    expect(screen.queryByText(/contents of house\.zip/)).toBeNull();
  });

  it("sends nothing when cancelled, and takes the same file again", async () => {
    const { container } = render(<BackupPage />);
    await chooseFile(container);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(/contents of house\.zip/)).toBeNull();
    expect(container.querySelector<HTMLInputElement>("input[type=file]")!.value).toBe("");
    await chooseFile(container);
    expect(screen.getByText(/contents of house\.zip/)).toBeTruthy();
    expect(importBackup).not.toHaveBeenCalled();
  });

  it("shows why a backup is refused, and waits for nothing", async () => {
    vi.mocked(restoreLocalBackup).mockRejectedValue(new Error("Invalid ZIP file"));
    render(<BackupPage />);
    await restoreB1();
    expect(await screen.findByText("Invalid ZIP file")).toBeTruthy();
    expect(useWebSocket.getState().restoreInProgress).toBe(false);
  });

  it.each([
    ["restored", null, /complete\./],
    ["partial", "some of the history was not written to InfluxDB", /incomplete/],
    ["failed", "Invalid ZIP file", /runs on the data it had before/],
  ] as const)("tells how the last restore ended: %s", async (status, error, text) => {
    serverHas({ last: { status, error, finishedAt: "2026-12-29T10:00:00Z" } });
    render(<BackupPage />);
    expect(await screen.findByText(text)).toBeTruthy();
    if (error) expect(screen.getByText(error)).toBeTruthy();
  });
});
