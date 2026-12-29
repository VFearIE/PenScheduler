#include <stdatomic.h>
#include <math.h>
#include <stdint.h>
#include <float.h>
#include <stddef.h>
#include <sys/types.h>
typedef double (*touch_distance_fn)(float);
#define TOUCH_PERMISSION_STATE_DEFINED 1
struct touch_permission_state {uintptr_t page;size_t length;int protection,active;dev_t device;ino_t inode;};
struct touch_shared_state {
 uint64_t magic;unsigned abi,size;
 _Atomic int enabled;_Atomic unsigned calls;_Atomic unsigned tenths;
 _Atomic(touch_distance_fn) original;
 _Atomic(uintptr_t) *slot;
 touch_distance_fn callback;
 atomic_flag control;
 struct touch_permission_state permission;
};
static struct touch_shared_state touch_local={.magic=UINT64_C(0x5053544f55434831),.abi=2,.size=sizeof(struct touch_shared_state),.tenths=29,.control=ATOMIC_FLAG_INIT};
static struct touch_shared_state *touch_shared=&touch_local;
#define touch_enabled (touch_shared->enabled)
#define touch_calls (touch_shared->calls)
#define touch_multiplier_tenths (touch_shared->tenths)
#define touch_original (touch_shared->original)
/* Require an actual Number at the JS boundary, then an exact decimal tenth.
 * Comparing against n/10 accepts every representable UI tenth without accepting
 * nearby non-step values (including nextafter neighbours). Never clamp input. */
static int touch_set_multiplier(double value){
 if(!isfinite(value)||value<0.1||value>10.0)return 0;
 unsigned tenths=(unsigned)round(value*10.0);
 if(value!=(double)tenths/10.0)return 0;
 atomic_store_explicit(&touch_multiplier_tenths,tenths,memory_order_release);
 return 1;
}
static double touch_scaled_distance(float velocity){
 touch_distance_fn original=atomic_load_explicit(&touch_original,memory_order_acquire);
 double distance=original(velocity);
 if(!atomic_load_explicit(&touch_enabled,memory_order_acquire))return distance;
 atomic_fetch_add_explicit(&touch_calls,1,memory_order_relaxed);
 if(!isfinite(distance)||distance<0)return distance;
 double multiplier=(double)atomic_load_explicit(&touch_multiplier_tenths,memory_order_acquire)/10.0;
 /* Preserve finite output even at the representable distance limit. */
 return multiplier>1.0&&distance>DBL_MAX/multiplier?DBL_MAX:distance*multiplier;
}

#define touch_pending (touch_shared->permission)
