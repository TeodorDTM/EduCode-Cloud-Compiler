// Linux Node-API shim. Only kernel credentials and the fixed systemd listener.
#define _GNU_SOURCE
#include <node_api.h>
#include <pwd.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

#define CHECK(condition) do { if (!(condition)) { \
    napi_throw_error(env, NULL, "Manager credentials unavailable"); return NULL; \
} } while (0)
#define OK(call) CHECK((call) == napi_ok)

static napi_value identity(napi_env env, unsigned uid, unsigned gid, int pid) {
    napi_value value, prop;
    OK(napi_create_object(env, &value));
    OK(napi_create_uint32(env, uid, &prop));
    OK(napi_set_named_property(env, value, "uid", prop));
    OK(napi_create_uint32(env, gid, &prop));
    OK(napi_set_named_property(env, value, "gid", prop));
    OK(napi_create_int32(env, pid, &prop));
    OK(napi_set_named_property(env, value, "pid", prop));
    return value;
}

static napi_value peer(napi_env env, napi_callback_info info) {
    napi_value arg;
    size_t count = 1;
    int32_t fd;
    struct ucred cred;
    socklen_t len = sizeof(cred);
    OK(napi_get_cb_info(env, info, &count, &arg, NULL, NULL));
    CHECK(count == 1);
    OK(napi_get_value_int32(env, arg, &fd));
    CHECK(fd > 3 && getsockopt(fd, SOL_SOCKET, SO_PEERCRED, &cred, &len) == 0);
    CHECK(len == sizeof(cred));
    return identity(env, cred.uid, cred.gid, cred.pid);
}

static napi_value listener(napi_env env, napi_callback_info info) {
    (void)info;
    struct sockaddr_un address = {0};
    socklen_t len = sizeof(address);
    CHECK(getsockname(3, (struct sockaddr *)&address, &len) == 0);
    CHECK(address.sun_family == AF_UNIX &&
          strncmp(address.sun_path, "/run/educode-manager.sock", sizeof(address.sun_path)) == 0);
    struct passwd *manager = getpwnam("educode-manager");
    CHECK(manager && getuid() != 0 && manager->pw_uid == getuid() && manager->pw_gid == getgid());
    struct passwd *web = getpwnam("educode-web");
    CHECK(web && web->pw_uid != getuid() && web->pw_gid != getgid());
    return identity(env, web->pw_uid, web->pw_gid, 0);
}

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[] = {
        {.utf8name="peer", .method=peer},
        {.utf8name="listener", .method=listener}
    };
    OK(napi_define_properties(env, exports, 2, methods));
    return exports;
}
