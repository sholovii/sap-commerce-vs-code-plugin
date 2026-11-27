// What list and map merge directives left in some beans, as a started server's core context has
// them. Paste into hAC's scripting console (Groovy), set NAMES, and run. A name is a bean
// (`aList`), or a bean and the property or field a directive names (`aBean.someList`). It prints
// the lines that packages/server/smoke/mergeDirectives.smoke.ts prints for the same names
// (TARGETS=a,b.c), so the two can be compared with diff:
//   <bean>[.<property>]: <item>, …                  (a list)
//   <bean>[.<property>] <key>: <value>              (a map, one line an entry, in the map's order;
//                                                    by key when it isn't a LinkedHashMap)
// An item or value is a bean's name, the class of a bean without one, "a text", an enum's name,
// [a list] or {a map}. It reads only: no commit, nothing saved, no bean made.
import de.hybris.platform.core.Registry
import org.springframework.aop.support.AopUtils

def NAMES = ['commercePlaceOrderMethodHooks', 'customerCleanupHooks', 'promotionActionStrategiesMapping']

def context = Registry.getApplicationContext()
// The name of each bean made so far (of the core context and the global one above it), by identity.
def names = new IdentityHashMap()
for (def c = context; c != null; c = c.parent) {
    def factory = c.autowireCapableBeanFactory
    factory.singletonNames.each { name ->
        def bean = factory.getSingleton(name)
        if (bean != null) names.putIfAbsent(bean, name)
    }
}
def shown
shown = { v ->
    if (v == null) return 'null'
    if (v instanceof CharSequence) return "\"${v}\""
    if (v instanceof Enum) return v.name()
    if (v instanceof Class) return v.name
    if (names.containsKey(v)) return names[v]
    if (v instanceof List || v instanceof Set) return '[' + v.collect { shown(it) }.join(', ') + ']'
    if (v instanceof Map) return '{' + v.collect { k, x -> "${shown(k).replace('"', '')}=${shown(x)}" }.join(', ') + '}'
    return AopUtils.getTargetClass(v).name
}
def key = { k -> k instanceof Enum ? k.name() : k instanceof Class ? k.name : names.containsKey(k) ? names[k] : String.valueOf(k) }
// The property's getter, as listPropertyDescriptor reads it, else the field, as fieldName does.
def read = { bean, property ->
    def getter = bean.class.methods.find { it.name == 'get' + property.capitalize() && it.parameterCount == 0 }
    if (getter) return getter.invoke(bean)
    for (def type = bean.class; type != null; type = type.superclass) {
        def field = type.declaredFields.find { it.name == property }
        if (field) {
            field.accessible = true
            return field.get(bean)
        }
    }
    return null
}
NAMES.each { wanted ->
    def (name, property) = wanted.tokenize('.') + [null]
    def bean = context.getBean(name)
    def held = property ? read(bean, property) : bean
    if (held instanceof List) {
        println "${wanted}: " + held.collect { shown(it) }.join(', ')
    } else if (held instanceof Map) {
        def lines = held.collect { k, v -> "${wanted} ${key(k)}: ${shown(v)}" }
        (held instanceof LinkedHashMap ? lines : lines.sort()).each { println it }
    } else {
        println "${wanted}: (not a list or map: ${held == null ? 'null' : held.class.name})"
    }
}
return null
