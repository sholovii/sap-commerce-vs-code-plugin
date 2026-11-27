// What some converters, populator lists and configurable populators run, as a started server's
// core context has them. Paste into hAC's scripting console (Groovy), set NAMES, and run. It
// prints the lines that packages/server/smoke/populators.smoke.ts prints for the same names
// (CONVERTERS=a,b,c), so the two can be compared with diff:
//   <converter>: <bean name, or the class of an inner bean>, …
//   <configurable populator> <option>: <bean name, or the class of an inner bean>
// It reads only: no commit, nothing saved.
import de.hybris.platform.converters.ModifiableConfigurablePopulator
import de.hybris.platform.converters.Populator
import de.hybris.platform.converters.PopulatorList
import de.hybris.platform.core.Registry
import org.springframework.aop.framework.Advised
import org.springframework.aop.support.AopUtils
import org.springframework.beans.factory.BeanFactoryUtils

def NAMES = ['productConverter', 'cartConverter', 'productConfiguredPopulator']

def context = Registry.getApplicationContext()
// The bean name of each populator (of the core context and the global one above it); singletons
// only, so that nothing new is made. An inner bean has no name: its class is printed.
def names = new IdentityHashMap()
BeanFactoryUtils.beansOfTypeIncludingAncestors(context, Populator, false, false).each { name, bean -> names.putIfAbsent(bean, name) }
def shown = { p -> names[p] ?: AopUtils.getTargetClass(p).name }
def target = { bean -> AopUtils.isAopProxy(bean) && bean instanceof Advised ? bean.targetSource.target : bean }
// A configurable populator keeps its map in a field its getter doesn't make public.
def optionsOf = { bean ->
    for (def type = bean.getClass(); type != null; type = type.superclass) {
        def field = type.declaredFields.find { it.name == 'populators' && Map.isAssignableFrom(it.type) }
        if (field) {
            field.accessible = true
            return field.get(bean) ?: [:]
        }
    }
    return [:]
}
NAMES.each { name ->
    def bean = target(context.getBean(name))
    if (bean instanceof PopulatorList) {
        println "${name}: " + (bean.populators ?: []).findAll { it != null }.collect { shown(it) }.join(', ')
    } else if (bean instanceof ModifiableConfigurablePopulator) {
        optionsOf(bean).collect { option, populator -> "${name} ${option}: ${shown(populator)}" }.sort().each { println it }
    } else {
        println "${name}: (not a converter)"
    }
}
return null
