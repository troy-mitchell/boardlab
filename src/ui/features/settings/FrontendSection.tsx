/** 工作台外观: the other workbench frontends this boardd offers; switching saves the choice in this browser. */
import { GroupedList, Panel, Row, StatusDot } from '../../components/index.ts'
import { overridable } from '../../frontend/overridable.tsx'
import { chooseFrontend, forgetFrontend, type FrontendOption } from './useFrontends.ts'

export interface FrontendRowProps {
  /** The frontend, whether it is the one in use, and the address that opens it. */
  frontend: FrontendOption
}

export const FrontendRow = overridable('FrontendRow', function FrontendRow({ frontend }: FrontendRowProps) {
  return (
    <Row className="settings-frontend-row" data-frontend-id={frontend.id}>
      <div className="settings-frontend-main">
        <span className="settings-frontend-name">{frontend.name}</span>
        <span className="settings-frontend-sub">{frontend.detail}</span>
      </div>
      {frontend.current && <StatusDot tone="mine" label="正在使用" />}
      {frontend.switchable && (
        <a
          className="btn settings-frontend-link"
          href={frontend.href}
          onClick={() => { chooseFrontend(frontend.id) }}
        >
          切换
        </a>
      )}
    </Row>
  )
})

export interface FrontendSectionProps {
  /** The frontends to offer, from `useFrontends()`. */
  frontends: FrontendOption[]
}

export const FrontendSection = overridable('FrontendSection', function FrontendSection({ frontends }: FrontendSectionProps) {
  const reset = frontends.find(frontend => frontend.saved)
  return (
    <Panel padded>
      <div className="stack-16">
        <div className="settings-card-title-wrap">
          <h2 className="settings-card-title">工作台外观</h2>
          <p className="settings-card-sub">选择打开哪个工作台。切换会保存在这个浏览器里，下次打开仍然生效；boardd 的默认外观不变。</p>
        </div>
        <GroupedList>
          {frontends.map(frontend => <FrontendRow key={frontend.id} frontend={frontend} />)}
        </GroupedList>
        {reset && (
          <div className="settings-frontend-reset">
            <a
              className="btn settings-frontend-link"
              href={reset.href}
              onClick={() => { forgetFrontend() }}
            >
              恢复默认
            </a>
            <span className="settings-frontend-sub">清除这个浏览器保存的选择，下次打开使用 boardd 的默认外观。</span>
          </div>
        )}
      </div>
    </Panel>
  )
})
