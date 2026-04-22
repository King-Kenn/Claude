# gstack Usage Guide

`gstack` is a Linux command-line tool that prints the stack trace of a running process. It works by attaching GDB to the target process, capturing backtraces for all threads, then detaching — without stopping or killing the process.

## Installation

`gstack` is typically bundled with the `gdb` package on RPM-based distributions.

**RHEL / CentOS / Fedora:**
```bash
sudo dnf install gdb        # Fedora / RHEL 8+
sudo yum install gdb        # CentOS / RHEL 7
```

**Verify it's available:**
```bash
which gstack
```

> **Note:** On Debian/Ubuntu systems, `gstack` is not packaged by default. Use `pstack` (`sudo apt install pstack`) or `eu-stack` (`sudo apt install elfutils`) as alternatives.

## Basic Usage

```bash
gstack <PID>
```

Where `<PID>` is the numeric process ID of the target process.

### Find the PID of a process

```bash
# By process name
pgrep myapp
pidof myapp

# Via ps
ps aux | grep myapp
```

## Examples

### Inspect a single-threaded process

```bash
gstack 1234
```

Output:
```
#0  0x00007f3a1b2c3d4e in nanosleep () from /lib64/libc.so.6
#1  0x00007f3a1b2c1f23 in sleep () from /lib64/libc.so.6
#2  0x0000000000401150 in main ()
```

### Inspect a multi-threaded process

`gstack` automatically shows all threads:

```bash
gstack 5678
```

Output:
```
Thread 3 (Thread 0x7f3a1b000700 (LWP 5680)):
#0  pthread_cond_wait () from /lib64/libpthread.so.0
#1  0x0000000000402abc in worker_thread ()

Thread 2 (Thread 0x7f3a1a800700 (LWP 5679)):
#0  0x00007f3a1b2c3d4e in read () from /lib64/libc.so.6
#1  0x0000000000401f00 in io_loop ()

Thread 1 (Thread 0x7f3a1bc00740 (LWP 5678)):
#0  0x00007f3a1b2c3d4e in poll () from /lib64/libc.so.6
#1  0x0000000000401800 in main ()
```

### Save output to a file

```bash
gstack 1234 > stack-$(date +%Y%m%d-%H%M%S).txt
```

### Capture multiple snapshots (poor-man's profiling)

```bash
for i in $(seq 1 10); do
  gstack 1234
  sleep 1
done > snapshots.txt
```

## Permissions

- Run as the **same user** who owns the process, or
- Run as **root** (required for processes owned by other users)

```bash
sudo gstack 1234
```

## Common Use Cases

| Situation | What to look for |
|---|---|
| Process hung / unresponsive | Threads blocked in `futex`, `pthread_cond_wait`, or a syscall |
| High CPU usage | Threads in tight loops or unexpected hot paths |
| Deadlock | Multiple threads waiting on each other's locks |
| Crash investigation | Snapshot the stack before the process dies |

## Troubleshooting

**`Could not attach to process`**
- You don't have permission. Run with `sudo`.
- `ptrace` is restricted by the kernel: check `/proc/sys/kernel/yama/ptrace_scope`. A value of `1` restricts tracing to parent processes; set to `0` temporarily with `sudo sysctl kernel.yama.ptrace_scope=0`.

**`gstack: command not found`**
- Install `gdb`, or use an alternative (`pstack`, `eu-stack`).

**Output shows `??` instead of function names**
- Debug symbols are stripped. Install the debuginfo package for the binary:
  ```bash
  sudo dnf debuginfo-install myapp
  ```

## Alternatives

| Tool | Platform | Notes |
|---|---|---|
| `pstack` | Linux (most distros) | Simpler, similar output |
| `eu-stack` | Linux | Part of `elfutils`, supports DWARF |
| `jstack` | JVM processes | Java thread dumps |
| `py-spy dump` | Python processes | Python stack traces |
| `lldb` | macOS | `thread backtrace all` |
