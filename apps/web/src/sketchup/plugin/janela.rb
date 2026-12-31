# encoding: UTF-8
require 'json'

module ParacatuMadeiras
  # A janelinha é uma tela do nosso sistema aberta dentro do SketchUp: melhorias nela chegam sem instalar o plugin de novo.
  module Janela
    CHAVE = 'ParacatuMadeiras'.freeze

    class << self
      def endereco
        e = Sketchup.read_default(CHAVE, 'endereco', ENDERECO).to_s
        e.empty? ? ENDERECO : e
      end

      def trocar_endereco
        r = UI.inputbox(['Endereço'], [endereco], 'Endereço do sistema')
        return unless r
        e = r[0].strip.sub(%r{/+\z}, '')
        return UI.messagebox('O endereço precisa começar com https:// ou http://') unless e =~ %r{\Ahttps?://[^\s/]+\z}
        Sketchup.write_default(CHAVE, 'endereco', e)
        @dlg.close if @dlg && @dlg.visible?
        abrir
      end

      # Botão da barra: abre a janela já no lugar certo.
      def ir(aba)
        aberta = @dlg && @dlg.visible?
        abrir(aba)
        mandar('a' => 'ir', 'aba' => aba) if aberta
      end

      def abrir(aba = nil)
        if @dlg && @dlg.visible?
          @dlg.bring_to_front
          return
        end
        @dlg = UI::HtmlDialog.new(dialog_title: 'Paracatu Madeiras', preferences_key: "#{CHAVE}.janela2", scrollable: true, resizable: true,
                                  width: 480, height: 800, min_width: 400, min_height: 420, style: UI::HtmlDialog::STYLE_UTILITY)
        @dlg.add_action_callback('pm') { |_c, txt| receber(txt) }
        @dlg.set_on_closed { @dlg = nil }
        @dlg.set_url("#{endereco}/sketchup?skp=#{VERSAO}#{"&aba=#{aba}" if aba}")
        @dlg.show
        vigiar(Sketchup.active_model)
      end

      def mandar(h)
        @dlg.execute_script("window.pmRecebe && window.pmRecebe(#{JSON.generate(h)})") if @dlg
      end

      def receber(txt)
        x = JSON.parse(txt)
        model = Sketchup.active_model
        case x['a']
        when 'estado' then return estado
        when 'abrir' then return (UI.openURL(x['url']) if x['url'].to_s =~ %r{\Ahttps?://}i)
        when 'colocar'
          model.select_tool(Colocar.new(x) { estado })
          Sketchup.focus if Sketchup.respond_to?(:focus) # as setas e o Tab valem no desenho
          return
        end
        @meu = true
        case x['a']
        when 'trocar' then Desenho.trocar(model, x, x['junto'])
        when 'projeto' then Desenho.operacao(model, 'Projeto', x['junto']) { Desenho.guardar_projeto(model, x['projeto']) }
        when 'apagar' then Desenho.apagar(model, x['ids'])
        when 'escolher' then Desenho.escolher(model, x['ids'])
        when 'rodapes' then return Desenho.rodapes(model, x)
        when 'cotas' then return Desenho.cotas(model, x)
        end
        estado
      rescue StandardError => e
        puts "Paracatu Madeiras: #{e.message}\n#{e.backtrace.first(6).join("\n")}"
        mandar('a' => 'erro', 'txt' => e.message)
      ensure
        @meu = false
      end

      def estado(escreve = true)
        return unless @dlg
        antes = @meu
        @meu = true
        mandar('a' => 'estado', 'v' => VERSAO, 'e' => Desenho.estado(Sketchup.active_model, escreve))
      ensure
        @meu = antes
      end

      # O SketchUp avisa no meio da mudança: a leitura espera ele terminar, e várias seguidas viram uma só.
      def mudou(escreve = true)
        return if @meu || !@dlg
        @escreve = @escreve.nil? ? escreve : @escreve && escreve
        return if @espera
        @espera = UI.start_timer(0.15, false) do
          @espera = nil
          pode = @escreve
          @escreve = nil
          begin
            estado(pode)
          rescue StandardError => e
            puts "Paracatu Madeiras: #{e.message}"
          end
        end
      end

      def vigiar(model)
        return unless model
        @do_modelo ||= DoModelo.new
        @da_selecao ||= DaSelecao.new
        model.remove_observer(@do_modelo)
        model.selection.remove_observer(@da_selecao)
        model.add_observer(@do_modelo)
        model.selection.add_observer(@da_selecao)
      end
    end

    class DoModelo < Sketchup::ModelObserver
      def onTransactionCommit(_m)
        Janela.mudou
      end
      def onTransactionUndo(_m)
        Janela.mudou(false)
      end
      def onTransactionRedo(_m)
        Janela.mudou(false)
      end
      def onActivePathChanged(_m)
        Janela.mudou(false)
      end
    end

    class DaSelecao < Sketchup::SelectionObserver
      def onSelectionBulkChange(_s)
        Janela.mudou(false)
      end
      def onSelectionCleared(_s)
        Janela.mudou(false)
      end
      def onSelectionAdded(_s, _e)
        Janela.mudou(false)
      end
      def onSelectionRemoved(_s, _e)
        Janela.mudou(false)
      end
    end

    class DoPrograma < Sketchup::AppObserver
      def onNewModel(m)
        Janela.vigiar(m)
        Janela.mudou(false)
      end
      alias onOpenModel onNewModel
      alias onActivateModel onNewModel
    end
  end
end
