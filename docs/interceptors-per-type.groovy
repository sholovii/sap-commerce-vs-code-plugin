// What runs for some types, by kind, as a started server's interceptor registry has it. Paste into
// hAC's scripting console (Groovy), set TYPES, and run. It prints the lines that
// packages/server/smoke/interceptors.smoke.ts prints for the same types (TYPES=a,b,c), so the two
// can be compared with diff:
//   <Type> <kind>: <bean name, or the class of an inner bean>, …
// It reads only: no commit, nothing saved.
import de.hybris.platform.core.Registry
import de.hybris.platform.servicelayer.interceptor.Interceptor
import org.springframework.aop.support.AopUtils
import org.springframework.beans.factory.BeanFactoryUtils

def TYPES = ['Product', 'Address']

def context = Registry.getApplicationContext()
def registry = context.getBean('interceptorRegistry')
// The bean name of each interceptor (of the core context and the global one above it); singletons
// only, so that nothing new is made. An inner bean has no name: its class is printed.
def names = new IdentityHashMap()
BeanFactoryUtils.beansOfTypeIncludingAncestors(context, Interceptor, false, false).each { name, bean -> names.putIfAbsent(bean, name) }
def kinds = [
    initDefaults: 'getInitDefaultsInterceptors',
    load        : 'getLoadInterceptors',
    prepare     : 'getPrepareInterceptors',
    validate    : 'getValidateInterceptors',
    remove      : 'getRemoveInterceptors',
]
TYPES.each { type ->
    kinds.each { kind, method ->
        def interceptors = registry."$method"(type)
        println "${type} ${kind}: " + interceptors.collect { names[it] ?: AopUtils.getTargetClass(it).name }.join(', ')
    }
}
return null
