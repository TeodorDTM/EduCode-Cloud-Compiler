FROM eccc-student-base:24.04

COPY docker/educode-init.c /tmp/educode-init.c
RUN gcc -Wall -Wextra -Werror -O2 -static -s /tmp/educode-init.c -o /educode-init

# Noble may already have the ubuntu user at UID/GID 1000.
RUN set -eux; \
    if getent passwd ubuntu >/dev/null; then \
        test "$(id -u ubuntu)" = 1000; \
        userdel -r ubuntu; \
    fi; \
    if getent group ubuntu >/dev/null; then groupdel ubuntu; fi; \
    groupadd --gid 1000 student; \
    useradd --uid 1000 --gid student --create-home --shell /bin/bash student; \
    printf 'student ALL=(ALL:ALL) NOPASSWD: ALL\n' > /etc/sudoers.d/student; \
    chmod 0440 /etc/sudoers.d/student; \
    visudo -cf /etc/sudoers.d/student; \
    install -d -o student -g student /home/student/workspace /home/student/cloud; \
    printf '\nexport PS1="\\[\\033[01;32m\\]\\u@\\h\\[\\033[00m\\]:\\[\\033[01;34m\\]\\w\\[\\033[00m\\]\\$ "\n' >> /etc/bash.bashrc

ENV TERM=xterm-256color HOME=/home/student
USER student
WORKDIR /home/student/workspace
CMD ["/educode-init"]
