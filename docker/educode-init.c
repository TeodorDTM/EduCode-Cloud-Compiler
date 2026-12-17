// The only image code allowed before the live Sentry check. No shell, dynamic
// loader, user configuration, subprocesses or input from the persistent home.
#include <signal.h>
#include <unistd.h>

static void stop(int signum) {
    (void)signum;
    _exit(0);
}

int main(void) {
    if (signal(SIGTERM, stop) == SIG_ERR || signal(SIGINT, stop) == SIG_ERR ||
        signal(SIGCHLD, SIG_IGN) == SIG_ERR)
        return 1;
    for (;;) pause();
}
