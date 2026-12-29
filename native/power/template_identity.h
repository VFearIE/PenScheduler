/* Preserve every DT byte in diagnostics; identity does not grant capability. */
#ifndef PS_POWER_TEMPLATE_IDENTITY_H
#define PS_POWER_TEMPLATE_IDENTITY_H
#include <stddef.h>
static void stock_identity_hex(const unsigned char *b,size_t n,char *out){
 static const char hex[]="0123456789abcdef";
 for(size_t i=0;i<n;i++){out[2*i]=hex[b[i]>>4];out[2*i+1]=hex[b[i]&15];}
 out[2*n]=0;
}
#endif
